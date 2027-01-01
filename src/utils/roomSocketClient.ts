import type {
  ClientEventMap,
  ClientEventType,
  ServerEventMap,
  ServerEventType,
} from '../../shared/realtimeProtocol';
import {
  HEARTBEAT_REQUEST,
  ROOM_CLOSE_CODES,
  isObjectRecord,
  isServerEventType,
  parseWireEnvelope,
} from '../../shared/realtimeProtocol';

type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';
type DisconnectReason = 'close' | 'error' | 'manual';

/** Closes after which reconnecting would be wrong. */
const FINAL_CLOSE_REASONS = new Map<number, 'replaced' | 'room-full'>([
  [ROOM_CLOSE_CODES.replaced, 'replaced'],
  [ROOM_CLOSE_CODES.roomFull, 'room-full'],
]);

const HEARTBEAT_INTERVAL_MS = 20_000;
const HEARTBEAT_TIMEOUT_MS = 10_000;
/** Shorter, because a move that got lost holds up the game. */
const MOVE_ANSWER_TIMEOUT_MS = 5_000;

/** Events raised by the connection itself rather than the room. */
export interface LocalEventMap {
  connect: { recovered: boolean };
  disconnect: { reason: DisconnectReason };
  reconnecting: { attempt: number; delayMs: number };
  'transport-fallback': { url: string; index: number; total: number };
  unavailable: { reason: 'reconnect-exhausted'; attempts: number };
  'closed-by-room': { reason: 'replaced' | 'room-full' };
}

type RoomSocketEventMap = ServerEventMap & LocalEventMap;
type EventHandler<K extends keyof RoomSocketEventMap> = (payload: RoomSocketEventMap[K]) => void;

type QueuedMessage = {
  type: ClientEventType;
  payload?: unknown;
};

const DEFAULT_WEBSOCKET_PATHS = ['/ws', '/api/ws'];
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 8;

interface RuntimeLocation {
  protocol: string;
  host: string;
}

interface RuntimeEnv {
  VITE_REALTIME_WS_URL?: unknown;
  VITE_REALTIME_WS_PATHS?: unknown;
  VITE_REALTIME_MAX_RECONNECT_ATTEMPTS?: unknown;
}

export interface RoomSocketRuntimeConfig {
  websocketUrl?: string | null;
  websocketPaths?: string[] | string | null;
  maxReconnectAttempts?: number | string | null;
}

interface BuildUrlCandidatesParams {
  roomId: string;
  location: RuntimeLocation;
  websocketUrl?: string | null;
  websocketPaths?: string[] | string | null;
}

interface ResolvedRuntimeConfig {
  websocketUrl: string | null;
  websocketPaths: string[] | string | null;
  maxReconnectAttempts: number;
}

export interface RoomSocketClient {
  id: string | null;
  connectionState: ConnectionState;
  on: <K extends keyof RoomSocketEventMap>(event: K, handler: EventHandler<K>) => void;
  emit: <K extends ClientEventType>(
    event: K,
    ...payload: ClientEventMap[K] extends undefined ? [] : [ClientEventMap[K]]
  ) => void;
  disconnect: () => void;
}

function nextReconnectDelayMs(attempt: number): number {
  const cappedAttempt = Math.min(attempt, 6);
  const exponential = 500 * 2 ** (cappedAttempt - 1);
  const baseDelay = Math.min(15_000, exponential);
  const jitter = Math.floor(Math.random() * 300);
  return baseDelay + jitter;
}

function toWebSocketProtocol(protocol: string): string {
  return protocol === 'https:' ? 'wss:' : 'ws:';
}

function normalizePath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) {
    return '';
  }
  return trimmed.startsWith('/') ? trimmed.replace(/\/+$/, '') : `/${trimmed.replace(/\/+$/, '')}`;
}

function parsePathCandidates(rawPaths?: string[] | string | null): string[] {
  if (Array.isArray(rawPaths)) {
    return rawPaths.map(normalizePath).filter(Boolean);
  }
  if (typeof rawPaths === 'string') {
    return rawPaths
      .split(',')
      .map((entry) => normalizePath(entry))
      .filter(Boolean);
  }
  return [];
}

function parseMaxReconnectAttempts(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return DEFAULT_MAX_RECONNECT_ATTEMPTS;
}

function buildUrlFromBase(baseUrl: string, roomId: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return `${trimmed}/${encodeURIComponent(roomId)}`;
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}

export function buildWebSocketUrlCandidates({
  roomId,
  location,
  websocketUrl,
  websocketPaths,
}: BuildUrlCandidatesParams): string[] {
  if (websocketUrl && websocketUrl.trim()) {
    return [buildUrlFromBase(websocketUrl, roomId)];
  }

  const protocol = toWebSocketProtocol(location.protocol);
  const pathCandidates = parsePathCandidates(websocketPaths);
  const paths = pathCandidates.length > 0 ? pathCandidates : DEFAULT_WEBSOCKET_PATHS;
  const urls = paths.map((path) => `${protocol}//${location.host}${path}/${encodeURIComponent(roomId)}`);
  return dedupe(urls);
}

function resolveRuntimeConfig(overrides?: RoomSocketRuntimeConfig): ResolvedRuntimeConfig {
  const runtimeEnv = ((import.meta as { env?: RuntimeEnv }).env ?? {}) as RuntimeEnv;

  const websocketUrl = overrides?.websocketUrl ?? (typeof runtimeEnv.VITE_REALTIME_WS_URL === 'string' ? runtimeEnv.VITE_REALTIME_WS_URL : null);
  const websocketPaths =
    overrides?.websocketPaths ??
    (typeof runtimeEnv.VITE_REALTIME_WS_PATHS === 'string' ? runtimeEnv.VITE_REALTIME_WS_PATHS : null);
  const maxReconnectAttempts = parseMaxReconnectAttempts(
    overrides?.maxReconnectAttempts ?? runtimeEnv.VITE_REALTIME_MAX_RECONNECT_ATTEMPTS,
  );

  return {
    websocketUrl,
    websocketPaths,
    maxReconnectAttempts,
  };
}

export function createRoomSocket(roomId: string, runtimeOverrides?: RoomSocketRuntimeConfig): RoomSocketClient {
  const runtimeConfig = resolveRuntimeConfig(runtimeOverrides);
  const wsUrls = buildWebSocketUrlCandidates({
    roomId,
    location: window.location,
    websocketUrl: runtimeConfig.websocketUrl,
    websocketPaths: runtimeConfig.websocketPaths,
  });

  const listeners = new Map<keyof RoomSocketEventMap, Set<(payload: unknown) => void>>();
  const pending: QueuedMessage[] = [];

  let socket: WebSocket | null = null;
  let reconnectTimer: number | null = null;
  let reconnectAttempt = 0;
  let hasConnected = false;
  /** The player left, or the room turned this client away. */
  let finished = false;
  let heartbeatTimer: number | null = null;
  let heardFromServer = false;
  let urlIndex = 0;

  const dispatch = <K extends keyof RoomSocketEventMap>(event: K, payload: RoomSocketEventMap[K]) => {
    const handlers = listeners.get(event);
    if (!handlers) {
      return;
    }
    for (const handler of handlers) {
      handler(payload);
    }
  };

  const setConnectionState = (state: ConnectionState) => {
    client.connectionState = state;
  };

  const flushPending = (currentSocket: WebSocket) => {
    while (pending.length > 0) {
      const message = pending.shift();
      if (!message) {
        continue;
      }
      currentSocket.send(JSON.stringify(message));
    }
  };

  const stopHeartbeat = () => {
    if (heartbeatTimer !== null) {
      window.clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const cancelReconnect = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  // A connection can die without a close event, for example when a phone changes
  // networks. The server answers pings, so silence means it is gone.
  const beat = (currentSocket: WebSocket, onSilence: () => void, patienceMs = HEARTBEAT_TIMEOUT_MS) => {
    stopHeartbeat();
    heardFromServer = false;
    currentSocket.send(HEARTBEAT_REQUEST);
    heartbeatTimer = window.setTimeout(() => {
      heartbeatTimer = null;
      if (heardFromServer) {
        scheduleBeat(currentSocket, onSilence);
      } else {
        onSilence();
      }
    }, patienceMs);
  };

  const scheduleBeat = (currentSocket: WebSocket, onSilence: () => void) => {
    heartbeatTimer = window.setTimeout(() => beat(currentSocket, onSilence), HEARTBEAT_INTERVAL_MS);
  };

  let checkConnection = (_patienceMs?: number) => {};

  const connect = () => {
    if (finished) {
      return;
    }

    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    setConnectionState(hasConnected ? 'reconnecting' : 'connecting');

    const currentUrl = wsUrls[urlIndex] ?? wsUrls[0];
    const currentSocket = new WebSocket(currentUrl);
    socket = currentSocket;

    currentSocket.addEventListener('open', () => {
      if (socket !== currentSocket || finished) {
        return;
      }

      reconnectAttempt = 0;
      setConnectionState('connected');
      const onSilence = () => {
        handleDisconnect('close');
        currentSocket.close();
      };
      checkConnection = (patienceMs) => beat(currentSocket, onSilence, patienceMs);
      scheduleBeat(currentSocket, onSilence);

      const recovered = hasConnected;
      hasConnected = true;
      dispatch('connect', { recovered });
      // The connect handler sends the room join handshake synchronously. Flush
      // other queued commands only after that identity-establishing message.
      flushPending(currentSocket);
    });

    currentSocket.addEventListener('message', (event) => {
      if (socket !== currentSocket || finished) {
        return;
      }

      heardFromServer = true;
      const parsed = parseWireEnvelope(event.data as string);
      if (!parsed || !isServerEventType(parsed.type)) {
        return;
      }

      if (parsed.type === 'connected') {
        const payload = parsed.payload;
        if (isObjectRecord(payload) && typeof payload.id === 'string') {
          client.id = payload.id;
        }
      }

      dispatch(parsed.type, (parsed as { payload?: unknown }).payload as RoomSocketEventMap[ServerEventType]);
    });

    const handleDisconnect = (reason: DisconnectReason, code?: number) => {
      if (socket !== currentSocket) {
        return;
      }

      stopHeartbeat();
      socket = null;
      client.id = null;
      dispatch('disconnect', { reason });

      const finalReason = code === undefined ? undefined : FINAL_CLOSE_REASONS.get(code);
      if (finalReason) {
        finish();
        dispatch('closed-by-room', { reason: finalReason });
        return;
      }

      if (!hasConnected && urlIndex < wsUrls.length - 1) {
        urlIndex += 1;
        dispatch('transport-fallback', {
          url: wsUrls[urlIndex],
          index: urlIndex + 1,
          total: wsUrls.length,
        });
        setConnectionState('connecting');
        connect();
        return;
      }

      if (reconnectAttempt >= runtimeConfig.maxReconnectAttempts) {
        setConnectionState('disconnected');
        dispatch('unavailable', { reason: 'reconnect-exhausted', attempts: reconnectAttempt });
        return;
      }

      reconnectAttempt += 1;
      const delayMs = nextReconnectDelayMs(reconnectAttempt);
      setConnectionState('reconnecting');
      dispatch('reconnecting', { attempt: reconnectAttempt, delayMs });

      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delayMs);
    };

    currentSocket.addEventListener('close', (event) => {
      handleDisconnect('close', event?.code);
    });

    currentSocket.addEventListener('error', () => {
      handleDisconnect('error');
    });
  };

  // Back online or back on screen: do not sit out a long retry delay, and do not
  // trust a connection that may have died while the page was suspended.
  const wake = () => {
    if (finished || document.visibilityState === 'hidden') {
      return;
    }
    if (socket?.readyState === WebSocket.OPEN) {
      checkConnection();
      return;
    }
    if (!socket) {
      cancelReconnect();
      reconnectAttempt = 0;
      connect();
    }
  };

  const finish = () => {
    finished = true;
    cancelReconnect();
    stopHeartbeat();
    window.removeEventListener('online', wake);
    document.removeEventListener('visibilitychange', wake);
    pending.length = 0;
    setConnectionState('disconnected');
  };

  const client: RoomSocketClient = {
    id: null,
    connectionState: 'connecting',
    on(event, handler) {
      const handlers = listeners.get(event) ?? new Set<(payload: unknown) => void>();
      handlers.add(handler as (payload: unknown) => void);
      listeners.set(event, handlers);
    },
    emit(event, ...payload) {
      const message: QueuedMessage =
        payload.length > 0 ? { type: event, payload: payload[0] } : { type: event };

      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(message));
        if (event === 'chess-move') {
          checkConnection(MOVE_ANSWER_TIMEOUT_MS);
        }
        return;
      }

      pending.push(message);
    },
    disconnect() {
      finish();
      if (socket) {
        const currentSocket = socket;
        socket = null;
        currentSocket.close(ROOM_CLOSE_CODES.leave, 'leave');
        dispatch('disconnect', { reason: 'manual' });
      }
      client.id = null;
      listeners.clear();
    },
  };

  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  connect();
  return client;
}

import assert from 'node:assert/strict';
import { RoomDurableObject } from '../../worker/src/RoomDurableObject';
import { callAgentRoom } from '../../worker/src/agentRoom';
import type { AgentRoomRequest } from '../../worker/src/mcp';
import { recordUsage } from './usageHarness';

export interface WireEnvelope {
  type: string;
  payload?: unknown;
}

export class MockSocketEndpoint {
  peer: MockSocketEndpoint | null = null;
  readonly incoming: string[] = [];
  private attachment: unknown = null;
  private readonly events = new EventTarget();
  private accepted = false;

  send(data: string): void {
    if (!this.peer) {
      return;
    }
    this.peer.receive(data);
  }

  private receive(data: string): void {
    this.incoming.push(data);
    if (this.accepted) {
      this.events.dispatchEvent(Object.assign(new Event('message'), { data }));
    }
  }

  /** Starts the events of a socket that the Worker opened. What came before is not lost. */
  accept(): void {
    this.accepted = true;
    this.incoming.forEach((data) => this.events.dispatchEvent(Object.assign(new Event('message'), { data })));
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    this.events.addEventListener(type, listener);
  }

  dispatch(event: Event): void {
    this.events.dispatchEvent(event);
  }

  /** The server closing its end. Browsers report the close back to the room later. */
  closed: { code?: number; reason?: string } | null = null;

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
    this.peer?.dispatch(new Event('close'));
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }
}

export class MockDurableObjectStorage {
  private readonly values = new Map<string, unknown>();
  alarmAt: number | null = null;

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }

  async put<T = unknown>(key: string, value: T): Promise<void> {
    this.values.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<boolean> {
    return this.values.delete(key);
  }

  async deleteAll(): Promise<void> {
    this.values.clear();
  }

  /** In the order of the keys, like the real one. `start` is included, `end` is not. */
  async list<T = unknown>({ prefix = '', start = '', end, limit = Infinity, reverse = false }: DurableObjectListOptions = {}): Promise<Map<string, T>> {
    const keys = [...this.values.keys()]
      .filter((key) => key.startsWith(prefix) && key >= start && (end === undefined || key < end))
      .sort();
    return new Map((reverse ? keys.reverse() : keys).slice(0, limit).map((key) => [key, this.values.get(key) as T]));
  }

  get size(): number {
    return this.values.size;
  }

  async setAlarm(scheduledTime: number | Date): Promise<void> {
    this.alarmAt = scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
  }

  async deleteAlarm(): Promise<void> {
    this.alarmAt = null;
  }
}

export class MockDurableObjectState {
  readonly storage = new MockDurableObjectStorage();
  autoResponse: { request: string; response: string } | null = null;
  /** The object that runs at the moment. After hibernation it is a new one. */
  room: RoomDurableObject | null = null;
  private sockets: MockSocketEndpoint[] = [];
  private readonly blockers: Promise<unknown>[] = [];

  acceptWebSocket(webSocket: WebSocket): void {
    this.sockets.push(webSocket as unknown as MockSocketEndpoint);
  }

  setWebSocketAutoResponse(pair: { request: string; response: string }): void {
    this.autoResponse = pair;
  }

  /** A deploy or crash drops every socket without telling the room. */
  loseSockets(): void {
    this.sockets.forEach((socket) => socket.peer?.dispatch(new Event('close')));
    this.sockets = [];
  }

  getWebSockets(): WebSocket[] {
    return this.sockets as unknown as WebSocket[];
  }

  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T> {
    const pending = callback();
    this.blockers.push(pending);
    return pending;
  }

  async waitForReady(): Promise<void> {
    await Promise.all(this.blockers);
  }
}

export function createSocketPair(): { client: MockSocketEndpoint; server: MockSocketEndpoint } {
  const client = new MockSocketEndpoint();
  const server = new MockSocketEndpoint();
  client.peer = server;
  server.peer = client;
  return { client, server };
}

export function parseMessages(messages: string[]): WireEnvelope[] {
  return messages.map((raw) => JSON.parse(raw) as WireEnvelope);
}

export function findLastMessage(messages: string[], type: string): WireEnvelope | undefined {
  const parsed = parseMessages(messages);
  for (let i = parsed.length - 1; i >= 0; i -= 1) {
    if (parsed[i].type === type) {
      return parsed[i];
    }
  }
  return undefined;
}

export async function flushAsyncWork(): Promise<void> {
  // Drain the command queue and all nested mock storage promises.
  await new Promise<void>((resolve) => setImmediate(resolve));
}

(globalThis as { WebSocketRequestResponsePair?: unknown }).WebSocketRequestResponsePair ??= class {
  constructor(readonly request: string, readonly response: string) {}
};

export interface TestSession {
  client: MockSocketEndpoint;
  server: MockSocketEndpoint;
  connectedId: string;
  roomFen: string;
}

export async function createRoom(state = new MockDurableObjectState(), env: Record<string, unknown> = {}) {
  const room = new RoomDurableObject(state as unknown as DurableObjectState, { ...recordUsage().env, ...env } as never);
  state.room = room;
  stateOf.set(room, state);
  await state.waitForReady();
  return { room, state };
}

const stateOf = new WeakMap<RoomDurableObject, MockDurableObjectState>();

// Node knows neither socket pairs nor responses that carry a socket.
const NodeResponse = globalThis.Response;
globalThis.Response = class extends NodeResponse {
  readonly webSocket: WebSocket | null;

  constructor(body?: BodyInit | null, init?: ResponseInit) {
    super(body, init?.status === 101 ? { ...init, status: 200 } : init);
    this.webSocket = init?.webSocket ?? null;
  }
} as typeof Response;
(globalThis as { WebSocketPair?: unknown }).WebSocketPair ??= class {
  constructor() {
    const { client, server } = createSocketPair();
    return { 0: client, 1: server };
  }
};

/** An agent's call, passed on the way the Worker does it. Whatever runs in `room` by then gets it. */
export async function agentCall(
  room: RoomDurableObject,
  request: AgentRoomRequest,
): Promise<{ error?: string; state?: Record<string, any> }> {
  const state = stateOf.get(room)!;
  return callAgentRoom({
    fetch: async (input) => {
      const response = await state.room!.fetch(input as Request);
      const client = response.webSocket as unknown as MockSocketEndpoint | null;
      if (client) {
        const server = client.peer as unknown as WebSocket;
        client.send = (data) => { state.room!.webSocketMessage(server, data); };
        client.close = (code) => { state.room!.webSocketClose(server, code); };
      }
      return response;
    },
  }, request);
}

/** Opens a socket the way fetch() does, without joining. */
export function openSocket(room: RoomDurableObject) {
  const { client, server } = createSocketPair();
  room.openSession(server as unknown as WebSocket);
  const connected = findLastMessage(client.incoming, 'connected');
  assert.ok(connected);
  return { client, server, connectedId: (connected.payload as { id: string }).id };
}

export async function sendTo(
  room: RoomDurableObject,
  session: { server: MockSocketEndpoint },
  type: string,
  payload?: unknown,
): Promise<void> {
  room.webSocketMessage(session.server as unknown as WebSocket, JSON.stringify({ type, payload }));
  await flushAsyncWork();
}

export async function joinRoom(
  room: RoomDurableObject,
  userName: string,
  options: Record<string, unknown> = {},
): Promise<TestSession> {
  const socket = openSocket(room);
  await sendTo(room, socket, 'join-room', { userName, supportsResetApproval: true, ...options });
  const roomState = findLastMessage(socket.client.incoming, 'room-state');
  return { ...socket, roomFen: (roomState?.payload as { fen: string } | undefined)?.fen ?? '' };
}

export async function closeSocket(
  room: RoomDurableObject,
  session: { server: MockSocketEndpoint },
  code = 1006,
): Promise<void> {
  room.webSocketClose(session.server as unknown as WebSocket, code);
  await flushAsyncWork();
}

/** "player/w", "spectator/null", or undefined when never told. */
export function seatOf(session: { client: MockSocketEndpoint }): string | undefined {
  const payload = findLastMessage(session.client.incoming, 'room-state')?.payload as
    { role: string; myColor: string | null } | undefined;
  return payload && `${payload.role}/${payload.myColor}`;
}

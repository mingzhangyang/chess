import type {
  ClientEnvelope,
  Env,
  MoveRejectCode,
  RoomActionType,
  ServerEnvelope,
  WorkerErrorCode,
} from './types';
import {
  isInboundMessageWithinLimit,
  validateChatPayload,
  validateTargetedSignalPayload,
} from './payloadValidation';
import { logEvent, timeControlName, type GameEvent } from './eventLog';
import { SlidingWindowRateLimiter } from './rateLimiter';
import {
  HEARTBEAT_REQUEST,
  HEARTBEAT_RESPONSE,
  ROOM_CLOSE_CODES,
  isClientEventType,
  isObjectRecord,
  isResumeToken,
  isTimeControl,
  type IceServer,
  parseWireEnvelope,
} from '../../shared/realtimeProtocol';
import { RoomStateStore } from './RoomStateStore';
import { SeatStore } from './SeatStore';
import { createIceServerProvider } from './turnCredentials';
import { SessionRegistry, type Session } from './SessionRegistry';

interface JoinPayload {
  userName?: unknown;
  supportsResetApproval?: unknown;
  supportsAbandonment?: unknown;
  resumeToken?: unknown;
  timeControl?: unknown;
  color?: unknown;
}

interface PendingRoomAction {
  expiresAt: number;
  revision: number;
  requestId: string;
  action: RoomActionType;
  requesterId: string;
  approverId: string;
}

const PENDING_ACTION_TIMEOUT_MS = 60_000;
const PENDING_ACTION_STORAGE_KEY = 'pending-room-action';
const OCCUPANCY_STORAGE_KEY = 'room-occupancy';
/** People in a room. Players returning to their own seat are always let in. */
export const MAX_ROOM_SESSIONS = 32;
/** Sockets that opened but have not joined; the oldest makes way for a new one. */
export const MAX_PENDING_CONNECTIONS = 16;
/** A room nobody has entered or left for this long is deleted. */
export const ROOM_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
const MESSAGE_RATE_WINDOW_MS = 10_000;
const MAX_MESSAGES_PER_WINDOW = 120;
const MAX_CHAT_MESSAGES_PER_WINDOW = 10;
const MAX_SIGNAL_MESSAGES_PER_WINDOW = 60;

type RateLimitBucket = 'control' | 'chat' | 'signaling';

interface SessionRateLimiters {
  all: SlidingWindowRateLimiter;
  control: SlidingWindowRateLimiter;
  chat: SlidingWindowRateLimiter;
  signaling: SlidingWindowRateLimiter;
  lastNoticeAt: number;
}

function parsePendingRoomAction(value: unknown): PendingRoomAction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  if (
    typeof record.requestId !== 'string'
    || (record.action !== 'undo' && record.action !== 'swap' && record.action !== 'reset' && record.action !== 'draw')
    || typeof record.revision !== 'number' || !Number.isSafeInteger(record.revision)
    || typeof record.requesterId !== 'string'
    || typeof record.approverId !== 'string'
  ) {
    return null;
  }

  if (!record.requestId || !record.requesterId || !record.approverId) {
    return null;
  }

  return {
    // Requests stored before this field existed expire at the next alarm.
    expiresAt: typeof record.expiresAt === 'number' ? record.expiresAt : 0,
    revision: record.revision,
    requestId: record.requestId,
    action: record.action,
    requesterId: record.requesterId,
    approverId: record.approverId,
  };
}

function normalizeUserName(input: unknown): string {
  if (typeof input !== 'string') {
    return 'Anonymous';
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return 'Anonymous';
  }
  return trimmed.slice(0, 32);
}

export class RoomDurableObject {
  private readonly state: DurableObjectState;
  private readonly roomState: RoomStateStore;
  private readonly sessions: SessionRegistry;
  private readonly seats = new SeatStore();
  private expiresAt = 0;
  /** The players were brought together by the matchmaker. Only used for the log. */
  private matched = false;
  private alarmAt: number | null = null;
  private readonly rateLimiters = new Map<WebSocket, SessionRateLimiters>();
  private pendingRoomAction: PendingRoomAction | null = null;
  private commandQueue: Promise<void> = Promise.resolve();
  private readonly getIceServers: (now: number) => Promise<IceServer[]>;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.getIceServers = createIceServerProvider(env);
    this.roomState = new RoomStateStore(state);
    this.sessions = new SessionRegistry();

    this.state.blockConcurrencyWhile(async () => {
      await this.roomState.hydrate();
      this.pendingRoomAction = parsePendingRoomAction(
        await this.state.storage.get<unknown>(PENDING_ACTION_STORAGE_KEY),
      );
      this.sessions.hydrateFromWebSockets(this.state.getWebSockets());
      const stored = await this.state.storage.get<unknown>(OCCUPANCY_STORAGE_KEY);
      const occupancy = isObjectRecord(stored) ? stored : {};
      this.seats.hydrate(occupancy.seats, this.sessions.occupiedSeats(), Date.now());
      this.matched = occupancy.matched === true;
      this.expiresAt = typeof occupancy.expiresAt === 'number' ? occupancy.expiresAt : Date.now() + ROOM_TTL_MS;
    });
    this.state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(HEARTBEAT_REQUEST, HEARTBEAT_RESPONSE),
    );
  }

  async fetch(request: Request): Promise<Response> {
    const isUpgrade = request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
    if (!isUpgrade) {
      return new Response('Expected websocket upgrade', { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.openSession(server);

    return new Response(null, { status: 101, webSocket: client });
  }

  /** Accepts a socket. It takes part in the room only after `join-room`. */
  openSession(server: WebSocket): void {
    this.state.acceptWebSocket(server);
    const pending = this.sessions.pending();
    for (const ws of pending.slice(0, Math.max(0, pending.length - MAX_PENDING_CONNECTIONS + 1))) {
      this.dropSession(ws, ROOM_CLOSE_CODES.joinTimeout, 'join-timeout');
    }

    const session: Session = {
      id: crypto.randomUUID(),
      name: 'Anonymous',
      role: 'spectator',
      color: null,
      joined: false,
    };

    server.serializeAttachment(session);
    this.sessions.add(server, session);

    this.send(server, {
      type: 'connected',
      payload: { id: session.id },
    });
  }

  webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): void {
    const session = this.sessions.get(ws);
    if (!session) {
      return;
    }

    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    if (!isInboundMessageWithinLimit(text)) {
      this.sendError(ws, 'payload-too-large');
      return;
    }

    if (!this.allowGlobalRateLimit(ws)) {
      this.sendRateLimitError(ws);
      return;
    }

    const envelope = parseWireEnvelope(text);
    if (!envelope) {
      this.sendError(ws, 'invalid-payload');
      return;
    }

    if (!isClientEventType(envelope.type)) {
      this.sendError(ws, 'unknown-event');
      return;
    }

    const bucket = this.rateLimitBucketForEvent(envelope.type);
    if (!this.allowRateLimitedMessage(ws, bucket)) {
      this.sendRateLimitError(ws);
      return;
    }

    if (envelope.type !== 'join-room' && !session.joined) {
      this.sendError(ws, 'not-joined');
      return;
    }

    const event = envelope as ClientEnvelope;

    switch (event.type) {
      case 'join-room': {
        this.enqueueSessionCommand(ws, session, () => this.handleJoin(ws, session, event.payload as JoinPayload | undefined));
        return;
      }
      case 'chat-message': {
        this.enqueueSessionCommand(ws, session, () => this.handleChat(ws, session, event.payload));
        return;
      }
      case 'chess-move': {
        this.enqueueSessionCommand(ws, session, () => this.handleChessMove(ws, session, event.payload));
        return;
      }
      case 'request-reset':
      case 'reset-game': {
        this.enqueueSessionCommand(ws, session, () => this.handleResetGame(ws, session));
        return;
      }
      case 'request-undo': {
        this.enqueueSessionCommand(ws, session, () => this.handleActionRequest(ws, session, 'undo'));
        return;
      }
      case 'request-swap': {
        this.enqueueSessionCommand(ws, session, () => this.handleActionRequest(ws, session, 'swap'));
        return;
      }
      case 'request-draw': {
        this.enqueueSessionCommand(ws, session, () => this.handleActionRequest(ws, session, 'draw'));
        return;
      }
      case 'resign': {
        this.enqueueSessionCommand(ws, session, () => this.handleResign(ws, session));
        return;
      }
      case 'claim-win': {
        this.enqueueSessionCommand(ws, session, () => this.handleClaimWin(ws, session));
        return;
      }
      case 'action-response': {
        this.enqueueSessionCommand(ws, session, () => this.handleActionResponse(ws, session, event.payload));
        return;
      }
      case 'request-ice-servers': {
        this.enqueueSessionCommand(ws, session, () => {
          if (session.color) {
            // The room must not wait for an outside service.
            this.runInBackground(this.sendIceServers(ws));
          }
        });
        return;
      }
      case 'offer': {
        this.enqueueSessionCommand(ws, session, () => this.handleOfferAnswerCandidate(ws, session, event.payload, 'offer'));
        return;
      }
      case 'answer': {
        this.enqueueSessionCommand(ws, session, () => this.handleOfferAnswerCandidate(ws, session, event.payload, 'answer'));
        return;
      }
      case 'ice-candidate': {
        this.enqueueSessionCommand(ws, session, () => this.handleOfferAnswerCandidate(ws, session, event.payload, 'ice-candidate'));
        return;
      }
      default: {
        this.sendError(ws, 'unknown-event');
      }
    }
  }

  async alarm(): Promise<void> {
    const run = this.commandQueue.then(() => this.handleDeadlines());
    this.commandQueue = run.catch(() => undefined);
    // Let failures reach the runtime, which retries the alarm.
    await run;
  }

  /** A Durable Object has a single alarm, so every timeout in the room shares it. */
  private async handleDeadlines(): Promise<void> {
    this.alarmAt = null;
    const now = Date.now();

    await this.settleTimeout(now);
    if (this.pendingRoomAction && this.pendingRoomAction.expiresAt <= now) {
      await this.resolveAction(this.pendingRoomAction, false);
    }
    if (this.fillOpenSeats(now)) {
      this.syncRoomStateToAll();
      await this.persistOccupancy();
    }
    if (this.expiresAt <= now) {
      if (this.sessions.joined().length === 0) {
        await this.deleteRoom();
        return;
      }
      await this.persistOccupancy();
    }
    await this.scheduleAlarm();
  }

  private async scheduleAlarm(): Promise<void> {
    const deadlines = [this.expiresAt];
    if (this.pendingRoomAction) {
      deadlines.push(this.pendingRoomAction.expiresAt);
    }
    const opening = this.sessions.nextSpectator()
      && this.seats.nextOpening(this.sessions.occupiedSeats(), Date.now());
    if (opening) {
      deadlines.push(opening);
    }
    const flag = this.roomState.flagFallsAt();
    if (flag !== null) {
      deadlines.push(flag);
    }

    const next = Math.min(...deadlines);
    if (next !== this.alarmAt) {
      this.alarmAt = next;
      await this.state.storage.setAlarm(next);
    }
  }

  /** Someone entered or left: remember who sits where and restart the room's lifetime. */
  private async persistOccupancy(): Promise<void> {
    this.expiresAt = Date.now() + ROOM_TTL_MS;
    await this.state.storage.put(OCCUPANCY_STORAGE_KEY, {
      seats: this.seats.serialize(),
      expiresAt: this.expiresAt,
      matched: this.matched,
    });
  }

  private async deleteRoom(): Promise<void> {
    for (const ws of this.sessions.pending()) {
      this.dropSession(ws, ROOM_CLOSE_CODES.joinTimeout, 'join-timeout');
    }
    this.roomState.clear();
    this.seats.clear();
    this.matched = false;
    this.pendingRoomAction = null;
    await this.state.storage.deleteAlarm();
    await this.state.storage.deleteAll();
  }

  webSocketClose(ws: WebSocket, code?: number): void {
    this.handleDisconnect(ws, code === ROOM_CLOSE_CODES.leave);
  }

  webSocketError(ws: WebSocket): void {
    this.handleDisconnect(ws);
  }

  private async handleJoin(ws: WebSocket, session: Session, payload: JoinPayload | undefined): Promise<void> {
    if (session.joined) {
      this.sendError(ws, 'already-joined');
      return;
    }

    const token = isResumeToken(payload?.resumeToken) ? payload.resumeToken : undefined;
    if (token) {
      // After a network change the old socket can look alive for minutes.
      for (const stale of this.sessions.findSocketsByResumeToken(token)) {
        this.dropSession(stale, ROOM_CLOSE_CODES.replaced, 'replaced');
      }
    }

    const occupied = this.sessions.occupiedSeats();
    if (this.sessions.joined().length >= MAX_ROOM_SESSIONS && !this.seats.owns(token, occupied)) {
      this.sendError(ws, 'room-full');
      this.dropSession(ws, ROOM_CLOSE_CODES.roomFull, 'room-full');
      return;
    }

    session.name = normalizeUserName(payload?.userName);
    session.joined = true;
    session.resumeToken = token;
    session.supportsResetApproval = payload?.supportsResetApproval === true;
    session.supportsAbandonment = payload?.supportsAbandonment === true;
    const preferred = payload?.color === 'w' || payload?.color === 'b' ? payload.color : undefined;
    // Only the matchmaker gives out colors.
    this.matched ||= preferred !== undefined;
    const now = Date.now();
    const ownColor = this.seats.owns(token, occupied);
    const awayMs = ownColor && this.seats.awayMs(ownColor, now);
    if (awayMs !== null) {
      this.logGame({ event: 'player-returned', moves: this.roomState.getMoveCount(), awayMs });
    }
    session.color = this.seats.claim(token, occupied, now, preferred);
    session.role = session.color ? 'player' : 'spectator';
    ws.serializeAttachment(session);
    if (this.sessions.joined().length === 1 && isTimeControl(payload?.timeControl)) {
      await this.roomState.setTimeControl(payload.timeControl);
    }

    this.broadcast(
      {
        type: 'user-joined',
        payload: {
          id: session.id,
          name: session.name,
          role: session.role,
          color: session.color,
        },
      },
      session.id,
    );

    this.syncRoomStateToAll();
    await this.persistOccupancy();
  }

  private enqueueCommand(command: () => void | Promise<void>): void {
    this.commandQueue = this.commandQueue
      .then(() => command())
      .catch((error: unknown) => {
        console.error(JSON.stringify({ event: 'room-command-failed', error: String(error) }));
      });
  }

  private enqueueSessionCommand(
    ws: WebSocket,
    session: Session,
    command: () => void | Promise<void>,
  ): void {
    this.enqueueCommand(async () => {
      if (this.sessions.get(ws) !== session) {
        return;
      }
      // The alarm may be late. Time that has run out counts first.
      await this.settleTimeout(Date.now());
      await command();
      await this.scheduleAlarm();
    });
  }

  private async settleTimeout(now: number): Promise<void> {
    if (await this.roomState.settleTimeout(now)) {
      await this.announceGameEnd();
    }
  }

  /** The game ended without a move: drop open requests about it and tell everyone. */
  private async announceGameEnd(): Promise<void> {
    if (this.pendingRoomAction && this.pendingRoomAction.action !== 'swap') {
      await this.resolveAction(this.pendingRoomAction, false);
    }
    this.syncRoomStateToAll();
  }

  private async sendIceServers(ws: WebSocket): Promise<void> {
    const iceServers = await this.getIceServers(Date.now());
    this.send(ws, { type: 'ice-servers', payload: { iceServers } });
  }

  private async handleResign(ws: WebSocket, session: Session): Promise<void> {
    if (!session.color) {
      this.sendError(ws, 'spectator-cannot-request-action');
      return;
    }
    if (!this.roomState.isRunning()) {
      this.sendError(ws, 'game-not-running');
      return;
    }
    await this.roomState.finish(
      { winner: session.color === 'w' ? 'b' : 'w', reason: 'resignation' },
      Date.now(),
    );
    await this.announceGameEnd();
  }

  /** The opponent is gone. Playing on is still possible, so the player has to ask for the win. */
  private async handleClaimWin(ws: WebSocket, session: Session): Promise<void> {
    if (!session.color || this.claimInMs(session, Date.now()) !== 0) {
      this.sendError(ws, 'cannot-claim-win');
      return;
    }
    this.logGame({ event: 'win-claimed', moves: this.roomState.getMoveCount() });
    await this.roomState.finish({ winner: session.color, reason: 'abandonment' }, Date.now());
    await this.announceGameEnd();
  }

  /** Undefined if there is no win to claim, now or later. */
  private claimInMs(session: Session, now: number): number | undefined {
    const from = session.color && this.roomState.isUnderWay() ? this.seats.claimableFrom(session.color) : null;
    return from === null ? undefined : Math.max(0, from - now);
  }

  /** Before both sides have moved and after the end, coming and going means nothing. */
  private logGame(event: GameEvent): void {
    if (this.roomState.isUnderWay()) {
      logEvent({ ...event, matched: this.matched, timeControl: timeControlName(this.roomState.getTimeControl()) });
    }
  }

  private async clearPendingRoomAction(): Promise<void> {
    this.pendingRoomAction = null;
    await this.state.storage.delete(PENDING_ACTION_STORAGE_KEY);
  }

  private handleChat(ws: WebSocket, session: Session, payload: unknown): void {
    const validated = validateChatPayload(payload);
    if ('code' in validated) {
      if (validated.code !== 'empty-chat-message') {
        this.sendError(ws, validated.code);
      }
      return;
    }

    this.broadcast({
      type: 'chat-message',
      payload: {
        id: `${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        senderId: session.id,
        senderName: session.name,
        text: validated.text,
        timestamp: Date.now(),
      },
    });
  }

  private sendMoveRejected(ws: WebSocket, requestId: string, code: MoveRejectCode): void {
    this.send(ws, {
      type: 'move-rejected',
      payload: {
        requestId,
        code,
        fen: this.roomState.getFen(),
      },
    });
  }

  private async handleChessMove(ws: WebSocket, session: Session, payload: unknown): Promise<void> {
    const moveRequest = this.roomState.parseMoveRequestPayload(payload);
    if (!moveRequest) {
      this.sendError(ws, 'invalid-move-payload');
      return;
    }

    const previousFen = this.roomState.getFen();
    const result = await this.roomState.applyMove(moveRequest, {
      role: session.role,
      color: session.color,
    }, Date.now());
    if ('code' in result) {
      this.sendMoveRejected(ws, moveRequest.requestId, result.code);
      return;
    }

    if (this.roomState.getMoveCount() === 2) {
      this.logGame({ event: 'game-started' });
    }

    // A draw may be offered along with a move. The opponent declines by playing on.
    const pending = this.pendingRoomAction;
    const ownDrawOffer = pending?.action === 'draw' && pending.requesterId === session.id && this.roomState.isRunning();
    if (pending && pending.action !== 'swap' && !ownDrawOffer) {
      await this.resolveAction(pending, false);
    }
    this.send(ws, {
      type: 'move-accepted',
      payload: {
        requestId: moveRequest.requestId,
        fen: result.fen,
      },
    });

    this.broadcast({
      type: 'chess-move',
      payload: {
        fen: result.fen,
        previousFen,
        clock: this.roomState.getClock(Date.now()),
        actorId: session.id,
      },
    });
  }

  private async handleResetGame(ws: WebSocket, session: Session): Promise<void> {
    if (session.role !== 'player') {
      this.sendError(ws, 'spectator-cannot-reset');
      return;
    }
    const pending = this.pendingRoomAction;
    if (pending?.action === 'reset') {
      // Both want it: the second request is the consent. A repeated one adds nothing.
      if (pending.approverId === session.id) {
        await this.handleActionResponse(ws, session, { requestId: pending.requestId, accept: true });
      }
      return;
    }
    if (pending) {
      this.sendError(ws, 'action-request-pending');
      return;
    }
    if (this.sessions.findOpponentPlayer(session.id)) {
      return this.handleActionRequest(ws, session, 'reset');
    }
    const result = await this.roomState.reset(session.role);
    if ('code' in result) {
      this.sendError(ws, result.code);
      return;
    }

    this.broadcast({ type: 'reset-game' });
    this.syncRoomStateToAll();
  }

  private parseActionResponsePayload(payload: unknown): { requestId: string; accept: boolean } | null {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }
    const record = payload as Record<string, unknown>;
    if (typeof record.requestId !== 'string' || typeof record.accept !== 'boolean') {
      return null;
    }
    const requestId = record.requestId.trim();
    if (!requestId || requestId.length > 128) {
      return null;
    }
    return { requestId, accept: record.accept };
  }

  private async handleActionRequest(ws: WebSocket, session: Session, action: RoomActionType): Promise<void> {
    if (session.role !== 'player' || !session.color) {
      this.sendError(ws, 'spectator-cannot-request-action');
      return;
    }

    if (this.pendingRoomAction) {
      this.sendError(ws, 'action-request-pending');
      return;
    }

    if (action === 'undo' && !this.roomState.canUndo()) {
      this.sendError(ws, 'cannot-undo');
      return;
    }

    if (action === 'draw' && !this.roomState.isRunning()) {
      this.sendError(ws, 'game-not-running');
      return;
    }

    const opponent = this.sessions.findOpponentPlayer(session.id);
    if (!opponent) {
      this.sendError(ws, 'action-requires-opponent');
      return;
    }

    // Older clients render all non-undo prompts as swap requests.
    // Those that send resume tokens also know draw offers.
    const understands = (client: Session) =>
      action === 'draw' ? !!client.resumeToken : action !== 'reset' || !!client.supportsResetApproval;
    if (!understands(session) || !understands(opponent.session)) {
      this.sendError(ws, 'reset-update-required');
      return;
    }

    const pendingAction: PendingRoomAction = {
      expiresAt: Date.now() + PENDING_ACTION_TIMEOUT_MS,
      revision: this.roomState.getRevision(),
      requestId: crypto.randomUUID(),
      action,
      requesterId: session.id,
      approverId: opponent.session.id,
    };

    try {
      this.pendingRoomAction = pendingAction;
      await this.state.storage.put(PENDING_ACTION_STORAGE_KEY, pendingAction);
    } catch (error) {
      await this.clearPendingRoomAction().catch(() => undefined);
      console.error(JSON.stringify({ event: 'room-action-persistence-failed', error: String(error) }));
      this.sendError(ws, 'invalid-payload');
      return;
    }

    const requestId = pendingAction.requestId;

    this.broadcast({
      type: 'action-requested',
      payload: {
        requestId,
        action,
        requesterId: session.id,
        requesterName: session.name,
      },
    });
  }

  private async handleActionResponse(ws: WebSocket, session: Session, payload: unknown): Promise<void> {
    const parsedResponse = this.parseActionResponsePayload(payload);
    if (!parsedResponse) {
      this.sendError(ws, 'invalid-action-response');
      return;
    }

    const pendingAction = this.pendingRoomAction;
    if (!pendingAction || pendingAction.requestId !== parsedResponse.requestId) {
      this.sendError(ws, 'action-response-without-request');
      return;
    }

    if (session.id !== pendingAction.approverId) {
      this.sendError(ws, 'action-response-without-request');
      return;
    }

    const stale = (pendingAction.action === 'undo' || pendingAction.action === 'reset')
      && pendingAction.revision !== this.roomState.getRevision();
    if (!parsedResponse.accept || stale) {
      return this.resolveAction(pendingAction, false);
    }

    if (pendingAction.action === 'swap') {
      if (!this.sessions.swapPlayerColors()) {
        this.sendError(ws, 'action-requires-opponent');
        return this.resolveAction(pendingAction, false);
      }
      this.seats.swap();
      await this.persistOccupancy();
    } else if (pendingAction.action === 'draw') {
      if (!this.roomState.isRunning()) {
        return this.resolveAction(pendingAction, false);
      }
      await this.roomState.finish({ winner: null, reason: 'agreement' }, Date.now());
    } else {
      const result = pendingAction.action === 'undo'
        ? await this.roomState.undo(Date.now())
        : await this.roomState.reset(session.role);
      if ('code' in result) {
        this.sendError(ws, result.code);
        return this.resolveAction(pendingAction, false);
      }
    }

    await this.resolveAction(pendingAction, true);
    if (pendingAction.action === 'reset') {
      this.broadcast({ type: 'reset-game' });
    }
    this.syncRoomStateToAll();
  }

  private async resolveAction(pending: PendingRoomAction, accepted: boolean): Promise<void> {
    await this.clearPendingRoomAction();
    this.broadcast({
      type: 'action-resolved',
      payload: { requestId: pending.requestId, action: pending.action, accepted },
    });
  }

  private handleOfferAnswerCandidate(
    ws: WebSocket,
    session: Session,
    payload: unknown,
    type: 'offer' | 'answer' | 'ice-candidate',
  ): void {
    if (session.role !== 'player' || !session.color) {
      this.sendError(ws, 'invalid-signaling-payload');
      return;
    }

    const validated = validateTargetedSignalPayload(payload, type);
    if ('code' in validated) {
      this.sendError(ws, validated.code);
      return;
    }

    const target = this.sessions.findPlayerSocketBySessionId(validated.targetId);
    if (!target || target.session.id === session.id) {
      this.sendError(ws, 'invalid-signaling-payload');
      return;
    }

    if (type === 'offer') {
      this.send(target.ws, {
        type,
        payload: {
          senderId: session.id,
          offer: validated.signalPayload as unknown as RTCSessionDescriptionInit,
        },
      });
      return;
    }

    if (type === 'answer') {
      this.send(target.ws, {
        type,
        payload: {
          senderId: session.id,
          answer: validated.signalPayload as unknown as RTCSessionDescriptionInit,
        },
      });
      return;
    }

    this.send(target.ws, {
      type,
      payload: {
        senderId: session.id,
        candidate: validated.signalPayload as unknown as RTCIceCandidateInit,
      },
    });
  }

  /** Closes a socket from this side. Its own close event is ignored afterwards. */
  private dropSession(ws: WebSocket, code: number, reason: string): void {
    this.removeSession(ws);
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  /** Takes the session out of the room, leaving its seat empty. */
  private removeSession(ws: WebSocket): Session | null {
    const session = this.sessions.remove(ws);
    this.rateLimiters.delete(ws);
    if (!session?.joined) {
      return null;
    }

    const pending = this.pendingRoomAction;
    if (pending && (pending.requesterId === session.id || pending.approverId === session.id)) {
      this.runInBackground(this.resolveAction(pending, false));
    }
    this.broadcast({
      type: 'user-left',
      payload: session.id,
    });
    return session;
  }

  private handleDisconnect(ws: WebSocket, left = false): void {
    const session = this.removeSession(ws);
    if (!session) {
      return;
    }

    const now = Date.now();
    if (session.color) {
      this.seats.vacate(session.color, now, left);
      this.logGame({ event: 'player-away', moves: this.roomState.getMoveCount(), reason: left ? 'left' : 'dropped' });
    }
    this.fillOpenSeats(now);
    this.syncRoomStateToAll();
    this.runInBackground(this.persistOccupancy().then(() => this.scheduleAlarm()));
  }

  /** Moves waiting spectators into seats that are free to take. */
  private fillOpenSeats(now: number): boolean {
    let filled = false;
    for (;;) {
      const next = this.sessions.nextSpectator();
      const color = next && this.seats.claim(next.session.resumeToken, this.sessions.occupiedSeats(), now);
      if (!next || !color) {
        return filled;
      }
      filled = true;
      next.session.role = 'player';
      next.session.color = color;
      next.ws.serializeAttachment(next.session);
      this.send(next.ws, {
        type: 'seat-updated',
        payload: { role: next.session.role, myColor: color },
      });
    }
  }

  private runInBackground(work: Promise<unknown>): void {
    void work.catch((error: unknown) => {
      console.error(JSON.stringify({ event: 'room-background-work-failed', error: String(error) }));
    });
  }

  private syncRoomStateToAll(): void {
    const users = this.sessions.users();
    const fen = this.roomState.getFen();
    const fenHistory = this.roomState.getFenHistory();
    const now = Date.now();
    const clock = this.roomState.getClock(now);
    const result = this.roomState.getResult();
    const resultForOldClients = result?.reason === 'abandonment' ? { ...result, reason: 'resignation' as const } : result;
    for (const [ws, session] of this.sessions.joined()) {
      this.send(ws, {
        type: 'room-state',
        payload: {
          users,
          fen,
          fenHistory,
          clock,
          result: session.supportsAbandonment ? result : resultForOldClients,
          claimInMs: this.claimInMs(session, now),
          myColor: session.color,
          role: session.role,
        },
      });
    }
  }

  private send(ws: WebSocket, message: ServerEnvelope): void {
    this.sendSerialized(ws, JSON.stringify(message));
  }

  private sendSerialized(ws: WebSocket, serializedMessage: string): void {
    try {
      ws.send(serializedMessage);
    } catch {
      this.handleDisconnect(ws);
    }
  }

  private rateLimitBucketForEvent(eventType: string): RateLimitBucket {
    if (eventType === 'chat-message') {
      return 'chat';
    }
    if (eventType === 'offer' || eventType === 'answer' || eventType === 'ice-candidate'
      || eventType === 'request-ice-servers') {
      return 'signaling';
    }
    return 'control';
  }

  private getRateLimiters(ws: WebSocket): SessionRateLimiters {
    const existing = this.rateLimiters.get(ws);
    if (existing) {
      return existing;
    }

    const created: SessionRateLimiters = {
      all: new SlidingWindowRateLimiter({
        maxRequests: MAX_MESSAGES_PER_WINDOW,
        windowMs: MESSAGE_RATE_WINDOW_MS,
      }),
      control: new SlidingWindowRateLimiter({
        maxRequests: MAX_MESSAGES_PER_WINDOW,
        windowMs: MESSAGE_RATE_WINDOW_MS,
      }),
      chat: new SlidingWindowRateLimiter({
        maxRequests: MAX_CHAT_MESSAGES_PER_WINDOW,
        windowMs: MESSAGE_RATE_WINDOW_MS,
      }),
      signaling: new SlidingWindowRateLimiter({
        maxRequests: MAX_SIGNAL_MESSAGES_PER_WINDOW,
        windowMs: MESSAGE_RATE_WINDOW_MS,
      }),
      lastNoticeAt: 0,
    };
    this.rateLimiters.set(ws, created);
    return created;
  }

  private allowGlobalRateLimit(ws: WebSocket): boolean {
    const limiters = this.getRateLimiters(ws);
    return limiters.all.allow(Date.now());
  }

  private allowRateLimitedMessage(ws: WebSocket, bucket: RateLimitBucket): boolean {
    const limiters = this.getRateLimiters(ws);
    return limiters[bucket].allow(Date.now());
  }

  private sendRateLimitError(ws: WebSocket): void {
    const limiters = this.getRateLimiters(ws);
    const now = Date.now();
    if (now - limiters.lastNoticeAt >= 1_000) {
      limiters.lastNoticeAt = now;
      this.sendError(ws, 'rate-limited');
    }
  }

  private sendError(ws: WebSocket, code: WorkerErrorCode): void {
    this.send(ws, {
      type: 'error',
      payload: { code },
    });
  }

  private broadcast(message: ServerEnvelope, excludeSessionId?: string): void {
    const serializedMessage = JSON.stringify(message);
    for (const [ws, session] of this.sessions.joined()) {
      if ((message.type === 'action-requested' || message.type === 'action-resolved') && session.role !== 'player') {
        continue;
      }
      if (excludeSessionId && session.id === excludeSessionId) {
        continue;
      }
      this.sendSerialized(ws, serializedMessage);
    }
  }
}

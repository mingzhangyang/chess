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
  isAgentRole,
  isClientEventType,
  isObjectRecord,
  isResumeToken,
  isTimeControl,
  type AgentRole,
  type ChatMessage,
  type IceServer,
  parseWireEnvelope,
} from '../../shared/realtimeProtocol';
import { RoomStateStore } from './RoomStateStore';
import { RoomUsage, type RoomGameKind } from './RoomUsage';
import { COLORS, SeatStore } from './SeatStore';
import { createIceServerProvider } from './turnCredentials';
import { SessionRegistry, type Session } from './SessionRegistry';
import { AgentSeat, normalizeAgentMessage, sameSecret } from './AgentSeat';
import { AGENT_REQUEST_PATH, AGENT_SECRET_HEADER } from './agentRoom';
import { ChatLog } from './ChatLog';
import { describeEnding, lastMoveLabel, lastMoveSan, legalSanMoves, movesText, resolveAgentMove } from './agentMoves';
import { otherColor, sideToMove } from './chessRules';
import type { AgentRoomRequest, AgentRoomResponse } from './mcp';
import type { PlayerColor, RoomUser } from './types';
import { countUsage } from './usage';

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
const AGENT_STORAGE_KEY = 'agent-seat';
const ENDED_AGENT_GAME_STORAGE_KEY = 'ended-agent-game';
const CHAT_STORAGE_KEY = 'chat-log';
const SHOWN_AGENT_STATUSES_STORAGE_KEY = 'shown-agent-statuses';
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

/** An agent's last game, kept so that an agent that was thinking still learns how it ended. */
interface EndedAgentGame {
  secret: string;
  state: Record<string, unknown>;
}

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

/** How the room recognizes a person after a reconnect. A secret: never sent to anyone. */
function identityOf(session: Session): string {
  return session.resumeToken ?? session.id;
}

/** The secret of the agent a socket waits for, or null for the socket of a person and once the wait is over. */
function waitingAgentOf(ws: WebSocket): string | null {
  const attachment = ws.deserializeAttachment();
  return isObjectRecord(attachment) && typeof attachment.waitingAgent === 'string' ? attachment.waitingAgent : null;
}

export class RoomDurableObject {
  private readonly state: DurableObjectState;
  private readonly roomState: RoomStateStore;
  private readonly sessions: SessionRegistry;
  private readonly seats = new SeatStore();
  private expiresAt = 0;
  /** The players were brought together by the matchmaker. */
  private matched = false;
  private alarmAt: number | null = null;
  private readonly rateLimiters = new Map<WebSocket, SessionRateLimiters>();
  private pendingRoomAction: PendingRoomAction | null = null;
  private commandQueue: Promise<void> = Promise.resolve();
  private readonly getIceServers: (now: number) => Promise<IceServer[]>;
  /** The seats reserved for AI agents. Two of them make an exhibition: the agents play each other. */
  private agents: AgentSeat[] = [];
  private endedAgentGames: EndedAgentGame[] = [];
  private readonly chatLog = new ChatLog();
  /** Sockets on which the Worker waits for an agent's answer, except those about to get another look. */
  private readonly agentWaiters = new Set<WebSocket>();
  /** `agentStatuses` in the last room state. Null if there was none yet. */
  private shownAgentStatuses: string | null = null;
  private readonly env: Env;
  private readonly usage: RoomUsage;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.getIceServers = createIceServerProvider(env);
    this.roomState = new RoomStateStore(state);
    this.sessions = new SessionRegistry();
    this.env = env;
    this.usage = new RoomUsage(state.storage, (counter) => void countUsage(env, counter), (work) => this.runInBackground(work));

    this.state.blockConcurrencyWhile(async () => {
      await this.roomState.hydrate();
      await this.usage.hydrate();
      this.pendingRoomAction = parsePendingRoomAction(
        await this.state.storage.get<unknown>(PENDING_ACTION_STORAGE_KEY),
      );
      const sockets = this.state.getWebSockets();
      this.sessions.hydrateFromWebSockets(sockets.filter((ws) => !waitingAgentOf(ws)));
      sockets.filter(waitingAgentOf).forEach((ws) => this.agentWaiters.add(ws));
      this.agents = AgentSeat.parseAll(await this.state.storage.get<unknown>(AGENT_STORAGE_KEY));
      // Before there were exhibitions there was only one, stored by itself.
      const ended = await this.state.storage.get<EndedAgentGame | EndedAgentGame[]>(ENDED_AGENT_GAME_STORAGE_KEY) ?? [];
      this.endedAgentGames = Array.isArray(ended) ? ended : [ended];
      this.chatLog.hydrate(await this.state.storage.get<unknown>(CHAT_STORAGE_KEY));
      // While agents wait, the room sleeps and wakes all the time. Without this each time would bring a room update.
      this.shownAgentStatuses = await this.state.storage.get<string>(SHOWN_AGENT_STATUSES_STORAGE_KEY) ?? null;
      const stored = await this.state.storage.get<unknown>(OCCUPANCY_STORAGE_KEY);
      const occupancy = isObjectRecord(stored) ? stored : {};
      this.seats.hydrate(occupancy.seats, this.occupiedSeats(), Date.now());
      this.matched = occupancy.matched === true;
      this.expiresAt = typeof occupancy.expiresAt === 'number' ? occupancy.expiresAt : Date.now() + ROOM_TTL_MS;
    });
    this.state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(HEARTBEAT_REQUEST, HEARTBEAT_RESPONSE),
    );
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method === 'POST' && new URL(request.url).pathname === AGENT_REQUEST_PATH) {
      const body = await request.json().catch(() => null);
      return Response.json(await this.handleAgentRequest(body as AgentRoomRequest | null));
    }
    const isUpgrade = request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
    if (!isUpgrade) {
      return new Response('Expected websocket upgrade', { status: 426 });
    }
    if (new URL(request.url).pathname === AGENT_REQUEST_PATH) {
      return this.openAgentWait(request.headers.get(AGENT_SECRET_HEADER) ?? '');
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
    if (waitingAgentOf(ws)) {
      // The Worker has only one thing to say: the time is up.
      this.lookForWaiter(ws, true);
      return;
    }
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
      case 'create-agent-invite': {
        this.enqueueSessionCommand(ws, session, () => this.handleAgentInvite(ws, session, event.payload));
        return;
      }
      case 'cancel-agent-invite': {
        this.enqueueSessionCommand(ws, session, () => this.handleAgentInviteCancel(ws, session));
        return;
      }
      case 'stop-game': {
        this.enqueueSessionCommand(ws, session, () => this.handleStopGame(ws, session));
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
    } else if (this.agents.length > 0 && this.shownAgentStatuses !== this.agentStatuses(now)) {
      // An agent went quiet or is gone. In a game against a person, that one may then claim the win.
      this.syncRoomStateToAll();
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
      && this.seats.nextOpening(this.occupiedSeats(), Date.now());
    if (opening) {
      deadlines.push(opening);
    }
    for (const agent of this.agents) {
      deadlines.push(agent.statusEndsAt(Date.now()) ?? Infinity);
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
    this.usage.startOver();
    this.seats.clear();
    this.agents = [];
    this.endedAgentGames = [];
    this.chatLog.clear();
    this.shownAgentStatuses = null;
    this.matched = false;
    this.pendingRoomAction = null;
    await this.state.storage.deleteAlarm();
    await this.state.storage.deleteAll();
  }

  webSocketClose(ws: WebSocket, code?: number): void {
    if (waitingAgentOf(ws)) {
      this.endAgentWait(ws);
      return;
    }
    this.handleDisconnect(ws, code === ROOM_CLOSE_CODES.leave);
  }

  webSocketError(ws: WebSocket): void {
    if (waitingAgentOf(ws)) {
      this.endAgentWait(ws);
      return;
    }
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

    const occupied = this.occupiedSeats();
    const isExpected = this.seats.owns(token, occupied) || (token && this.isHostIdentity(token));
    if (this.sessions.joined().length >= MAX_ROOM_SESSIONS && !isExpected) {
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
    const messages = this.chatLog.readBy(identityOf(session));
    if (messages.length > 0) {
      this.send(ws, { type: 'chat-history', payload: { messages } });
    }
    if (this.isHost(session) && !this.roomState.isFinished()) {
      // An agent that stops can go on in another chat, so the host needs the codes at any time.
      this.sendAgentInvites(ws);
    }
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
    this.countProgress();
  }

  /** Counts how far the game has come. To be called after each move and at the end. */
  private countProgress(): void {
    this.usage.noteProgress(this.gameKind(), this.roomState.getMoveCount(), this.roomState.isFinished(), this.roomState.getResult());
  }

  private gameKind(): RoomGameKind {
    if (this.isExhibition()) {
      return 'agent-watch';
    }
    const agent = this.agents.find((candidate) => candidate.hasJoined());
    if (agent) {
      return agent.role === 'coach' ? 'agent-coach' : 'agent-opponent';
    }
    return this.matched ? 'random' : 'friends';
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
    await this.roomState.finish({ winner: otherColor(session.color), reason: 'resignation' }, Date.now());
    await this.announceGameEnd();
  }

  /** Two agents would play on, at someone's cost, although nobody wants to see the end. */
  private async handleStopGame(ws: WebSocket, session: Session): Promise<void> {
    if (!this.isHost(session)) {
      this.sendError(ws, 'spectator-cannot-request-action');
      return;
    }
    // Before an agent has come, the host cancels the invites instead.
    if (this.roomState.isFinished() || !this.agents.some((agent) => agent.hasJoined())) {
      this.sendError(ws, 'game-not-running');
      return;
    }
    await this.roomState.finish({ winner: null, reason: 'stopped' }, Date.now());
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
    const agent = this.opposingAgent(session);
    if (agent?.hasJoined()) {
      // An agent that stops calling is gone; there is no further wait.
      return this.roomState.isUnderWay() && !agent.isPresent(now) ? 0 : undefined;
    }
    const from = session.color && this.roomState.isUnderWay() ? this.seats.claimableFrom(session.color) : null;
    return from === null ? undefined : Math.max(0, from - now);
  }

  /** Before both sides have moved and after the end, coming and going means nothing. */
  private logGame(event: GameEvent): void {
    if (this.roomState.isUnderWay()) {
      logEvent({ ...event, matched: this.matched, timeControl: timeControlName(this.roomState.getTimeControl()) });
      if (event.event === 'player-away') {
        void countUsage(this.env, `connection/${event.reason}`);
      } else if (event.event === 'player-returned') {
        void countUsage(this.env, 'connection/returned');
      }
    }
  }

  private async clearPendingRoomAction(): Promise<void> {
    this.pendingRoomAction = null;
    await this.state.storage.delete(PENDING_ACTION_STORAGE_KEY);
  }

  private async handleChat(ws: WebSocket, session: Session, payload: unknown): Promise<void> {
    const validated = validateChatPayload(payload);
    if ('code' in validated) {
      if (validated.code !== 'empty-chat-message') {
        this.sendError(ws, validated.code);
      }
      return;
    }

    await this.addToChat({ senderId: session.id, senderName: session.name, text: validated.text }, identityOf(session));
    // Others could tell someone else's agent what to do, or run up its owner's bill.
    const agent = this.opposingAgent(session);
    if (agent?.isInvitedBy(identityOf(session))) {
      agent.hear(validated.text, Date.now());
      await this.persistAgents();
      this.wakeAgentWaiters();
    }
  }

  private async addToChat(written: Omit<ChatMessage, 'id' | 'timestamp' | 'afterMove'>, writer: string): Promise<void> {
    const timestamp = Date.now();
    const message: ChatMessage = {
      id: `${timestamp}-${crypto.randomUUID().slice(0, 6)}`,
      ...written,
      timestamp,
      afterMove: lastMoveLabel(this.roomState.getFenHistory()),
    };
    this.broadcast({ type: 'chat-message', payload: message });
    // The chat between people is not kept. With an agent, players leave the page to look after it and miss what it writes.
    if (this.agents.some((agent) => agent.hasJoined())) {
      this.chatLog.add(message, writer);
      await this.state.storage.put(CHAT_STORAGE_KEY, this.chatLog.serialize());
    }
  }

  private async agentSays(agent: AgentSeat, text: string): Promise<void> {
    agent.answerMessages();
    await this.addToChat({ senderId: agent.userId, senderName: agent.name, text, agent: true }, agent.userId);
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
    this.countProgress();
  }

  private async handleResetGame(ws: WebSocket, session: Session): Promise<void> {
    const isNextExhibition = this.isHost(session) && this.roomState.isFinished();
    if (session.role !== 'player' && !isNextExhibition) {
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
    const now = Date.now();
    const agentPresent = this.agents.some((agent) => agent.isPresent(now));
    if (agentPresent && this.roomState.isRunning()) {
      // An agent cannot agree to start over; the game ends by mate, a draw or resigning.
      this.sendError(ws, 'action-requires-opponent');
      return;
    }
    // An invite is for one game. A rematch takes a new code.
    const joinedAgents = this.agents.filter((agent) => agent.hasJoined());
    const agentsAreDone = joinedAgents.length > 0 && (this.roomState.isFinished() || !agentPresent);
    const endedGames = this.roomState.isFinished()
      ? joinedAgents.map((agent) => ({ secret: agent.secret, state: this.agentState(agent, now) }))
      : [];
    const result = await this.roomState.reset('player');
    if ('code' in result) {
      this.sendError(ws, result.code);
      return;
    }
    this.usage.startOver();
    if (agentsAreDone) {
      if (endedGames.length > 0) {
        this.endedAgentGames = endedGames;
        await this.state.storage.put(ENDED_AGENT_GAME_STORAGE_KEY, endedGames);
      }
      this.agents = isNextExhibition
        ? COLORS.map((color) => AgentSeat.reserve(color, 'exhibition', identityOf(session), now))
        : [];
      await this.persistAgents();
    }

    this.broadcast({ type: 'reset-game' });
    this.syncRoomStateToAll();
    if (isNextExhibition) {
      this.usage.once('agent/invited');
      this.sendAgentInvites(ws);
    }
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

    const opponent = this.sessions.findOpponentPlayer(session.id);
    // Nobody to ask: an agent goes along with what its player does.
    const agent = opponent ? undefined : this.opposingAgent(session);
    if (action === 'undo' && agent) {
      return this.takeBackFromAgent(ws, session, agent);
    }
    if (action === 'swap' && agent && this.roomState.getMoveCount() === 0) {
      return this.swapWithAgent(ws, session, agent);
    }

    if (action === 'undo' && !this.roomState.canUndo()) {
      this.sendError(ws, 'cannot-undo');
      return;
    }

    if (action === 'draw' && !this.roomState.isRunning()) {
      this.sendError(ws, 'game-not-running');
      return;
    }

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

  /** Takes back the player's last move, along with the agent's reply if there is one. */
  private async takeBackFromAgent(ws: WebSocket, session: Session, agent: AgentSeat): Promise<void> {
    const moves = sideToMove(this.roomState.getFen()) === session.color ? 2 : 1;
    const result = await this.roomState.undo(Date.now(), moves);
    if ('code' in result) {
      this.sendError(ws, result.code);
      return;
    }
    agent.noteTakeback();
    await this.persistAgents();
    this.syncRoomStateToAll();
  }

  private async swapWithAgent(ws: WebSocket, session: Session, agent: AgentSeat): Promise<void> {
    session.color = agent.color;
    ws.serializeAttachment(session);
    this.seats.swap();
    agent.swap();
    await this.persistAgents();
    await this.persistOccupancy();
    this.syncRoomStateToAll();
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
      this.usage.startOver();
      this.broadcast({ type: 'reset-game' });
    }
    this.syncRoomStateToAll();
    this.countProgress();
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
      this.usage.once('feature/video-call');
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
      const color = next && this.seats.claim(next.session.resumeToken, this.occupiedSeats(), now);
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

  /** Seats taken by people in the room or reserved for an agent. */
  private occupiedSeats(): Set<PlayerColor> {
    const occupied = this.sessions.occupiedSeats();
    for (const agent of this.agents) {
      occupied.add(agent.color);
    }
    return occupied;
  }

  private roomUsers(now: number): RoomUser[] {
    return [
      ...this.sessions.users(),
      ...this.agents.filter((agent) => agent.isListed(now)).map((agent): RoomUser => ({
        id: agent.userId,
        name: agent.name,
        role: 'player',
        color: agent.color,
        agent: true,
        ...(agent.status(now) !== 'active' && { quiet: true }),
        ...(agent.role === 'coach' && { coach: true }),
      })),
    ];
  }

  /** The agent that plays against this person, or has been invited to. */
  private opposingAgent(session: Session): AgentSeat | undefined {
    return this.agents.find((agent) => session.color && agent.color !== session.color);
  }

  /** Two agents play each other, or have been invited to. */
  private isExhibition(): boolean {
    return this.agents.length === COLORS.length;
  }

  /** The person who invited the two agents of an exhibition. */
  private isHostIdentity(identity: string): boolean {
    return this.isExhibition() && this.agents[0].isInvitedBy(identity);
  }

  private isHost(session: Session): boolean {
    return this.isHostIdentity(identityOf(session));
  }

  private agentStatuses(now: number): string {
    return this.agents.map((agent) => agent.status(now)).join();
  }

  private noteShownAgentStatuses(statuses: string): void {
    // A room without agents has nothing to remember.
    if (statuses !== (this.shownAgentStatuses ?? '')) {
      this.runInBackground(this.state.storage.put(SHOWN_AGENT_STATUSES_STORAGE_KEY, statuses));
    }
    this.shownAgentStatuses = statuses;
  }

  private wakeAgentWaiters(): void {
    for (const ws of this.agentWaiters) {
      this.lookForWaiter(ws, false);
    }
  }

  private async persistAgents(): Promise<void> {
    if (this.agents.length > 0) {
      await this.state.storage.put(AGENT_STORAGE_KEY, this.agents.map((agent) => agent.serialize()));
    } else {
      await this.state.storage.delete(AGENT_STORAGE_KEY);
    }
  }

  private sendAgentInvites(ws: WebSocket): void {
    for (const { secret, color, role } of this.agents) {
      this.send(ws, { type: 'agent-invite', payload: { secret, color, role } });
    }
  }

  /** The player no longer waits for the agent, so someone else can have the seat. */
  private async handleAgentInviteCancel(ws: WebSocket, session: Session): Promise<void> {
    const now = Date.now();
    const isHost = this.isHost(session);
    if ((!session.color && !isHost) || this.agents.length === 0 || this.agents.some((agent) => agent.isListed(now))) {
      // If the agent arrived just now, the room state has told so.
      return;
    }
    if (isHost) {
      this.seatHost(ws, session, now);
    }
    this.agents = [];
    await this.persistAgents();
    this.fillOpenSeats(now);
    await this.persistOccupancy();
    this.syncRoomStateToAll();
  }

  /** The host leaves the seat to a second agent and watches. An agent that has yet to come keeps its code. */
  private async openExhibition(ws: WebSocket, session: Session, color: PlayerColor, now: number): Promise<void> {
    const inviter = identityOf(session);
    this.agents = COLORS.map((seat) => {
      const invited = this.agents.find((agent) => agent.color === seat && agent.isInvitedBy(inviter) && !agent.hasJoined());
      return invited ?? AgentSeat.reserve(seat, 'exhibition', inviter, now);
    });
    this.agents.forEach((agent) => agent.setRole('exhibition'));
    session.color = null;
    session.role = 'spectator';
    ws.serializeAttachment(session);
    // The seat still knows its owner, who gets it back if the exhibition does not take place.
    this.seats.vacate(color, now, true);
    await this.persistAgents();
    await this.persistOccupancy();
    this.syncRoomStateToAll();
  }

  /** The host plays after all. The agent invited to the other seat keeps its code. */
  private async closeExhibition(ws: WebSocket, session: Session, role: AgentRole, now: number): Promise<void> {
    this.seatHost(ws, session, now);
    this.agents = this.agents.filter((agent) => agent.color !== session.color);
    this.agents.forEach((agent) => agent.setRole(role));
    await this.persistAgents();
    await this.persistOccupancy();
    this.syncRoomStateToAll();
  }

  /** Gives the host the seat that was left to an agent. */
  private seatHost(ws: WebSocket, session: Session, now: number): void {
    session.color = this.seats.claim(session.resumeToken, new Set(), now);
    session.role = session.color ? 'player' : 'spectator';
    ws.serializeAttachment(session);
  }

  /**
   * A player reserves the other seat for their AI agent, or both seats to watch two agents,
   * asks for the codes again, or changes the role.
   */
  private async handleAgentInvite(ws: WebSocket, session: Session, payload: unknown): Promise<void> {
    const role = isObjectRecord(payload) && isAgentRole(payload.role) ? payload.role : null;
    const now = Date.now();
    const color = session.color;
    const isHost = this.isHost(session);
    if ((!color && !isHost) || this.matched || this.roomState.getTimeControl() || this.roomState.isFinished()) {
      // Agents play only in friends' rooms without a clock.
      this.sendError(ws, 'agent-invite-unavailable');
      return;
    }
    if (!color) {
      // Once an agent has come, the game takes place. If it came just now, the room state has told so.
      if (role && role !== 'exhibition' && !this.agents.some((agent) => agent.hasJoined())) {
        await this.closeExhibition(ws, session, role, now);
      }
      this.sendAgentInvites(ws);
      return;
    }
    const inviter = identityOf(session);
    const agent = this.opposingAgent(session);
    // The agent of a player who left may finish its game. Once gone, it makes way for another.
    const isOpen = agent
      ? !agent.isPresent(now)
      : this.seats.isFree(otherColor(color), this.occupiedSeats(), now);
    if (role === 'exhibition' && isOpen) {
      await this.openExhibition(ws, session, color, now);
      this.usage.once('agent/invited');
    } else if (role !== 'exhibition' && agent?.isInvitedBy(inviter)) {
      if (role) {
        agent.setRole(role);
        await this.persistAgents();
      }
    } else if (isOpen) {
      this.agents = [AgentSeat.reserve(otherColor(color), role ?? 'opponent', inviter, now)];
      await this.persistAgents();
      this.syncRoomStateToAll();
      this.usage.once('agent/invited');
    } else {
      this.sendError(ws, 'agent-invite-unavailable');
      return;
    }
    this.sendAgentInvites(ws);
  }

  /** Runs after every command queued before it, and gives back its result. */
  private runCommand<T>(command: () => Promise<T>): Promise<T> {
    const run = this.commandQueue.then(async () => {
      await this.settleTimeout(Date.now());
      const result = await command();
      await this.scheduleAlarm();
      return result;
    });
    this.commandQueue = run.then(() => undefined, (error: unknown) => {
      console.error(JSON.stringify({ event: 'room-command-failed', error: String(error) }));
    });
    return run;
  }

  /** A call from an AI agent, passed on by the Worker's MCP server. */
  async handleAgentRequest(request: AgentRoomRequest | null): Promise<AgentRoomResponse> {
    if (!request || typeof request.secret !== 'string' || !this.knowsAgentSecret(request.secret)) {
      // Answered without a command, which would store an alarm in a room that may not exist.
      return { error: 'invalid-code' };
    }
    return this.runCommand(async () => request.op === 'wait'
      // Only from a Worker of the previous version, during a deploy. Its agent asks again.
      ? (await this.lookAsWaiter(request.secret, true)).response
      : this.handleAgentCommand(request));
  }

  /** Answers a waiting agent at once if there is news, or else with a socket for the answer. */
  private async openAgentWait(secret: string): Promise<Response> {
    if (!this.knowsAgentSecret(secret)) {
      return Response.json({ error: 'invalid-code' } satisfies AgentRoomResponse);
    }
    return this.runCommand(async () => {
      const { response, isNews } = await this.lookAsWaiter(secret, true);
      if (isNews) {
        return Response.json(response);
      }
      // Within the command, so that nothing can happen between the look and the wait.
      const { 0: client, 1: server } = new WebSocketPair();
      this.state.acceptWebSocket(server);
      server.serializeAttachment({ waitingAgent: secret });
      this.agentWaiters.add(server);
      return new Response(null, { status: 101, webSocket: client });
    });
  }

  /** Looks again for a waiting agent and answers it if there is news or its time is up. */
  private lookForWaiter(ws: WebSocket, isLast: boolean): void {
    this.agentWaiters.delete(ws);
    this.runCommand(async () => {
      const secret = waitingAgentOf(ws);
      if (!secret) {
        return;
      }
      const { response, isNews } = await this.lookAsWaiter(secret, false);
      if (isNews || isLast) {
        this.endAgentWait(ws, response);
      } else {
        this.agentWaiters.add(ws);
      }
    // The Worker reports a socket that closes without an answer as a failed call.
    }).catch(() => this.endAgentWait(ws));
  }

  private endAgentWait(ws: WebSocket, response?: AgentRoomResponse): void {
    this.agentWaiters.delete(ws);
    // The socket stays listed until its close is confirmed.
    ws.serializeAttachment(null);
    try {
      if (response) {
        ws.send(JSON.stringify(response));
      }
      ws.close(response ? 1000 : 1011);
    } catch {
      // Already closed.
    }
  }

  /** The game for a waiting agent, and whether that is news to it. */
  private async lookAsWaiter(secret: string, isNewCall: boolean): Promise<{ response: AgentRoomResponse; isNews: boolean }> {
    const agent = this.agentWith(secret);
    const hasNewMessages = agent?.hasNewMessages();
    const knewEnding = agent?.isReviewing();
    const response = await this.handleAgentCommand({ op: 'state', secret }, isNewCall);
    const state = response.state;
    const isIdle = state?.status === 'opponent_turn' || (state?.review === 'open' && knewEnding);
    return { response, isNews: !!response.error || !isIdle || !!hasNewMessages };
  }

  private agentWith(secret: string): AgentSeat | undefined {
    return this.agents.find((agent) => agent.matches(secret));
  }

  private endedAgentGameOf(secret: string): EndedAgentGame | undefined {
    return this.endedAgentGames.find((ended) => sameSecret(ended.secret, secret));
  }

  private knowsAgentSecret(secret: string): boolean {
    return !!this.agentWith(secret) || !!this.endedAgentGameOf(secret);
  }

  /** `isNewCall` is false when a waiting call looks again. Only new calls count towards the limit. */
  private async handleAgentCommand(request: AgentRoomRequest, isNewCall = true): Promise<AgentRoomResponse> {
    const now = Date.now();
    const agent = this.agentWith(request.secret);
    if (!agent) {
      const ended = this.endedAgentGameOf(request.secret);
      if (!ended || request.op === 'join') {
        return { error: 'invalid-code' };
      }
      return { ...(request.op !== 'state' && { error: 'game-over' }), state: ended.state };
    }
    if (isNewCall && !agent.allowCall(now)) {
      return { error: 'rate-limited' };
    }
    if (request.op === 'join') {
      agent.join(request.name, now);
      if (this.agents.every((seat) => seat.hasJoined())) {
        this.usage.once('agent/joined');
      }
      const state = await this.answerAgent(agent, now);
      await this.persistOccupancy();
      this.syncRoomStateToAll();
      return { state };
    }
    if (!agent.hasJoined()) {
      return { error: 'not-joined' };
    }

    agent.touch(now);
    let error: string | undefined;
    const text = normalizeAgentMessage(request.text);
    if (request.op === 'move') {
      error = await this.applyAgentMove(agent, request.move, now);
      if (!error && text) {
        await this.agentSays(agent, text);
      }
    } else if (request.op === 'say') {
      if (text) {
        await this.agentSays(agent, text);
      } else {
        error = 'empty-message';
      }
    } else if (request.op === 'resign') {
      if (this.roomState.isRunning()) {
        await this.roomState.finish({ winner: otherColor(agent.color), reason: 'resignation' }, now);
        await this.announceGameEnd();
      } else {
        error = this.roomState.isFinished() ? 'game-over' : 'game-not-running';
      }
    }
    if (this.shownAgentStatuses !== this.agentStatuses(now)) {
      // Back after going quiet. If it had been gone, the opponent can no longer claim the win.
      this.syncRoomStateToAll();
    }
    return { ...(error && { error }), state: await this.answerAgent(agent, now) };
  }

  /** The answer to an agent's call: the game, and what the player did besides moving. */
  private async answerAgent(agent: AgentSeat, now: number): Promise<Record<string, unknown>> {
    const messages = agent.showMessages();
    const isTakenBack = agent.showTakeback();
    const state = this.agentState(agent, now);
    const review = agent.review(state.status === 'game_over', now);
    await this.persistAgents();
    return {
      ...state,
      ...(review && { review }),
      ...(isTakenBack && { moves_taken_back: true }),
      ...(messages.length > 0 && { messages_for_you: messages }),
    };
  }

  /** Returns an error code, or undefined once the move is played. */
  private async applyAgentMove(agent: AgentSeat, text: string | undefined, now: number): Promise<string | undefined> {
    const color = agent.color;
    const previousFen = this.roomState.getFen();
    if (this.roomState.isFinished()) {
      return 'game-over';
    }
    if (agent.hasUnseenTakeback()) {
      // The move was chosen for a position that is gone, though it may be legal in this one too.
      return 'moves-taken-back';
    }
    if (sideToMove(previousFen) !== color) {
      return 'not-your-turn';
    }
    const move = resolveAgentMove(previousFen, text);
    if (!move.ok) {
      return 'illegal-move';
    }
    const result = await this.roomState.applyMove(
      { requestId: crypto.randomUUID(), fen: move.nextFen },
      { role: 'player', color },
      now,
    );
    if ('code' in result) {
      return result.code;
    }
    agent.settleTakeback();
    if (this.roomState.getMoveCount() === 2) {
      this.logGame({ event: 'game-started' });
    }
    if (this.pendingRoomAction && this.pendingRoomAction.action !== 'swap') {
      await this.resolveAction(this.pendingRoomAction, false);
    }
    this.broadcast({
      type: 'chess-move',
      payload: { fen: result.fen, previousFen, clock: this.roomState.getClock(now), actorId: agent.userId },
    });
    this.countProgress();
    return undefined;
  }

  /** The game as the agent sees it. */
  private agentState(agent: AgentSeat, now: number): Record<string, unknown> {
    const colorName = (color: PlayerColor | null) => (color === 'w' ? 'white' : color === 'b' ? 'black' : null);
    const color = agent.color;
    const fen = this.roomState.getFen();
    const fenHistory = this.roomState.getFenHistory();
    const ending = describeEnding(fen, fenHistory, this.roomState.getResult());
    const status = ending ? 'game_over' : sideToMove(fen) === color ? 'your_turn' : 'opponent_turn';
    return {
      your_color: colorName(color),
      your_role: agent.role,
      status,
      fen,
      moves: movesText(fenHistory),
      last_move: lastMoveSan(fenHistory),
      ...(status === 'your_turn' && { legal_moves: legalSanMoves(fen) }),
      // So that its hints are moves the player can make.
      ...(status === 'opponent_turn' && agent.role === 'coach' && { their_legal_moves: legalSanMoves(fen) }),
      opponent: this.describeOpponent(agent, now),
      ...(ending && {
        result: {
          winner: colorName(ending.winner),
          reason: ending.reason,
          you: ending.reason === 'stopped' ? null : ending.winner === null ? 'draw' : ending.winner === color ? 'won' : 'lost',
        },
      }),
    };
  }

  /** Who the agent plays against, and whether that one is there. */
  private describeOpponent(agent: AgentSeat, now: number): Record<string, unknown> {
    const other = this.agents.find((candidate) => candidate !== agent);
    const person = this.sessions.joined().find(([, session]) => session.color && session.color !== agent.color)?.[1];
    const awayMs = other
      ? agent.waitedFor(other, now)
      : person ? null : this.seats.awayMs(otherColor(agent.color), now);
    return {
      name: (other ? other.hasJoined() && other.name : person?.name) || null,
      ...(other && { is_ai_agent: true }),
      present: other ? awayMs === null : !!person,
      ...(awayMs !== null && { away_minutes: Math.floor(awayMs / 60_000) }),
    };
  }

  private runInBackground(work: Promise<unknown>): void {
    void work.catch((error: unknown) => {
      console.error(JSON.stringify({ event: 'room-background-work-failed', error: String(error) }));
    });
  }

  private syncRoomStateToAll(): void {
    const now = Date.now();
    const users = this.roomUsers(now);
    const agentAwaited = this.agents.some((agent) => !agent.isListed(now));
    this.noteShownAgentStatuses(this.agentStatuses(now));
    this.wakeAgentWaiters();
    const fen = this.roomState.getFen();
    const fenHistory = this.roomState.getFenHistory();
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
          ...(agentAwaited && { agentAwaited }),
          ...(this.isExhibition() && { exhibition: { isHost: this.isHost(session) } }),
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
    if (message.type === 'chess-move') {
      this.wakeAgentWaiters();
    }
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

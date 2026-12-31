export type PlayerColor = 'w' | 'b';
export type RoomRole = 'player' | 'spectator';

export interface RoomUser {
  id: string;
  name: string;
  role: RoomRole;
  color: PlayerColor | null;
  /** An AI agent playing through the MCP server, not a person in a browser. */
  agent?: boolean;
  /** An agent that has not called for a while and may have stopped. */
  quiet?: boolean;
  /** An agent that was invited as a coach. */
  coach?: boolean;
}

/**
 * What a player wants of their agent. A coach plays as well, but teaches along the way and goes over the game afterwards.
 * In an exhibition two agents play each other, and the player who invites them watches.
 */
export const AGENT_ROLES = ['opponent', 'coach', 'exhibition'] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export function isAgentRole(value: unknown): value is AgentRole {
  return (AGENT_ROLES as readonly unknown[]).includes(value);
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
  /** Written by an AI agent, whatever name it goes by. */
  agent?: boolean;
  /** The last move on the board when it was written, such as "12... Nf6". Empty before the first one. */
  afterMove: string;
}

/** A chat message as one person sees it. */
export interface RoomChatMessage extends ChatMessage {
  /** Written by this person, over this or an earlier connection. */
  own: boolean;
}

/** WebSocket close codes with a meaning beyond "the connection was lost". */
export const ROOM_CLOSE_CODES = {
  /** Sent by a client whose player chose to leave: the seat is released at once. */
  leave: 1000,
  /** The same player connected again. The old client must not reconnect. */
  replaced: 4001,
  /** The socket never joined and had to make room. */
  joinTimeout: 4002,
  roomFull: 4003,
} as const;

/** Raw text frames, answered by the runtime without waking a hibernating room. */
export const HEARTBEAT_REQUEST = 'ping';
export const HEARTBEAT_RESPONSE = 'pong';

const RESUME_TOKEN_PATTERN = /^[A-Za-z0-9-]{16,64}$/;

export function isResumeToken(value: unknown): value is string {
  return typeof value === 'string' && RESUME_TOKEN_PATTERN.test(value);
}

/** How long a player waits for a dropped opponent before claiming the win. */
export const CLAIM_WAIT_MS = 120_000;

export interface TimeControl {
  initialMs: number;
  incrementMs: number;
}

const isWholeNumberBetween = (value: unknown, min: number, max: number): boolean =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

export function isTimeControl(value: unknown): value is TimeControl {
  return isObjectRecord(value)
    && isWholeNumberBetween(value.initialMs, 30_000, 10_800_000)
    && isWholeNumberBetween(value.incrementMs, 0, 60_000);
}

/** What the lobby offers: minutes per player + seconds added per move. */
export const TIME_CONTROLS = ['3+2', '5+3', '10+5', '15+10', '30+0'] as const;

export const MATCH_QUEUE_PREFIX = 'match:';

/**
 * Where players who want a random opponent wait, one queue per time control.
 * Empty means no time limit. A queue takes the place of the room ID in the
 * WebSocket address and cannot be mistaken for one because of the colon.
 */
export function matchQueueId(timeControl: string): string {
  return `${MATCH_QUEUE_PREFIX}${timeControl || 'unlimited'}`;
}

export const MATCH_QUEUE_IDS: ReadonlySet<string> = new Set(['', ...TIME_CONTROLS].map(matchQueueId));

/** Remaining time when the message was sent. `running` is the side whose time is ticking. */
export interface ClockSnapshot extends TimeControl {
  w: number;
  b: number;
  running: PlayerColor | null;
}

/** An ending the position on the board does not show. */
export interface GameEnd {
  winner: PlayerColor | null;
  /** `stopped`: the host of an exhibition ended it, without a result. */
  reason: 'resignation' | 'agreement' | 'timeout' | 'abandonment' | 'stopped';
}

/** Same shape as the browser's RTCIceServer, which the Worker's types lack. */
export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export interface JoinRoomPayload {
  userName: string;
  /** Used only when this client opens a new room. */
  timeControl?: TimeControl;
  /** The color given by the matchmaker. Taken if that seat is open. */
  color?: PlayerColor;
  /** Secret that identifies this player when reconnecting. */
  resumeToken?: string;
  supportsResetApproval?: boolean;
  /** Knows the ending `abandonment`. Others are told it was a resignation. */
  supportsAbandonment?: boolean;
}

export interface MatchFoundPayload {
  roomId: string;
  color: PlayerColor;
}

export interface MoveRequestPayload {
  requestId: string;
  fen: string;
}

export interface MoveAcceptedPayload {
  requestId: string;
  fen: string;
}

export interface MoveRejectedPayload {
  requestId: string;
  fen: string;
  code: MoveRejectCode;
}

export type RoomActionType = 'undo' | 'swap' | 'reset' | 'draw';

export interface ActionResponsePayload {
  requestId: string;
  accept: boolean;
}

export interface ActionRequestedPayload {
  requestId: string;
  action: RoomActionType;
  requesterId: string;
  requesterName: string;
}

export interface ActionResolvedPayload {
  requestId: string;
  action: RoomActionType;
  accepted: boolean;
}

export interface TargetedOfferPayload {
  targetId: string;
  offer: RTCSessionDescriptionInit;
}

export interface TargetedAnswerPayload {
  targetId: string;
  answer: RTCSessionDescriptionInit;
}

export interface TargetedIceCandidatePayload {
  targetId: string;
  candidate: RTCIceCandidateInit;
}

export type SignalType = 'offer' | 'answer' | 'ice-candidate';

export interface RoomStatePayload {
  users: RoomUser[];
  fen: string;
  fenHistory?: string[];
  /** Absent in games without a time limit. */
  clock?: ClockSnapshot;
  result?: GameEnd;
  /** Set while the opponent is gone: the time until this player can claim the win, 0 for now. */
  claimInMs?: number;
  /** A seat is reserved for an AI agent that is not there: it has yet to join, or is gone. */
  agentAwaited?: boolean;
  /** Both seats are for AI agents. Personal: only the host gets the invites, stops the game and starts the next one. */
  exhibition?: { isHost: boolean };
  myColor: PlayerColor | null;
  role: RoomRole;
}

/** The seat reserved for the sender's AI agent. The code is `formatAgentCode(roomId, secret)`. An exhibition has one for each color. */
export interface AgentInvitePayload {
  secret: string;
  color: PlayerColor;
  role: AgentRole;
}

/** Without a role the agent keeps the one it has. A new one is an opponent. */
export interface AgentInviteRequest {
  role?: AgentRole;
}

export interface ConnectedPayload {
  id: string;
}

export interface SeatUpdatedPayload {
  role: RoomRole;
  myColor: PlayerColor | null;
}

/** Positions the server retains for move history and undo (current one included). */
export const MAX_FEN_HISTORY = 512;

export interface ChessMoveBroadcastPayload {
  fen: string;
  /** Position before this move; clients append `fen` when it matches their latest entry. */
  previousFen?: string;
  clock?: ClockSnapshot;
  actorId: string;
}

export interface OfferBroadcastPayload {
  senderId: string;
  offer: RTCSessionDescriptionInit;
}

export interface AnswerBroadcastPayload {
  senderId: string;
  answer: RTCSessionDescriptionInit;
}

export interface IceCandidateBroadcastPayload {
  senderId: string;
  candidate: RTCIceCandidateInit;
}

export type WorkerErrorCode =
  | 'invalid-payload'
  | 'payload-too-large'
  | 'rate-limited'
  | 'not-joined'
  | 'room-full'
  | 'already-joined'
  | 'unknown-event'
  | 'invalid-chat-payload'
  | 'empty-chat-message'
  | 'chat-message-too-long'
  | 'invalid-signaling-payload'
  | 'signaling-payload-too-large'
  | 'invalid-fen'
  | 'invalid-move-payload'
  | 'spectator-cannot-move'
  | 'not-your-turn'
  | 'illegal-move'
  | 'spectator-cannot-reset'
  | 'spectator-cannot-request-action'
  | 'action-requires-opponent'
  | 'reset-update-required'
  | 'action-request-pending'
  | 'invalid-action-response'
  | 'action-response-without-request'
  | 'cannot-undo'
  | 'game-not-running'
  | 'cannot-claim-win'
  | 'agent-invite-unavailable';

export type MoveRejectCode =
  | 'invalid-fen'
  | 'invalid-move-payload'
  | 'spectator-cannot-move'
  | 'not-your-turn'
  | 'illegal-move'
  | 'game-over';

export interface ErrorPayload {
  code: WorkerErrorCode;
}

export interface ClientEventMap {
  'join-room': JoinRoomPayload;
  'chat-message': string;
  'chess-move': MoveRequestPayload;
  'reset-game': undefined;
  'request-undo': undefined;
  'request-reset': undefined;
  'request-swap': undefined;
  'request-draw': undefined;
  'request-ice-servers': undefined;
  resign: undefined;
  'claim-win': undefined;
  /** Reserve the other seat for the sender's AI agent, or both for an exhibition, get the code again, or change the role. */
  'create-agent-invite': AgentInviteRequest;
  /** Give up the seat reserved for an agent that is not there. */
  'cancel-agent-invite': undefined;
  /** The host ends an exhibition without a result. */
  'stop-game': undefined;
  'action-response': ActionResponsePayload;
  offer: TargetedOfferPayload;
  answer: TargetedAnswerPayload;
  'ice-candidate': TargetedIceCandidatePayload;
  /** Answers `match-check`. Only match queues understand it. */
  'match-ready': undefined;
}

export interface ServerEventMap {
  connected: ConnectedPayload;
  'room-state': RoomStatePayload;
  'user-joined': RoomUser;
  'user-left': string;
  'seat-updated': SeatUpdatedPayload;
  'chat-message': ChatMessage;
  /** What was written while an AI agent had a seat. Follows the first `room-state` after joining, if there is anything. */
  'chat-history': { messages: RoomChatMessage[] };
  'chess-move': ChessMoveBroadcastPayload;
  'move-accepted': MoveAcceptedPayload;
  'move-rejected': MoveRejectedPayload;
  'reset-game': undefined;
  'action-requested': ActionRequestedPayload;
  'action-resolved': ActionResolvedPayload;
  offer: OfferBroadcastPayload;
  answer: AnswerBroadcastPayload;
  'ice-candidate': IceCandidateBroadcastPayload;
  /** Empty when the server has no relay configured. */
  'ice-servers': { iceServers: IceServer[] };
  /** Someone else is looking for an opponent. Are you still there? */
  'match-check': undefined;
  'match-found': MatchFoundPayload;
  'agent-invite': AgentInvitePayload;
  error: ErrorPayload;
}

export type ClientEventType = keyof ClientEventMap;
export type ServerEventType = keyof ServerEventMap;

type EnvelopeFromMap<M extends object, K extends keyof M> = M[K] extends undefined
  ? { type: K }
  : { type: K; payload: M[K] };

export type ClientEnvelope = {
  [K in ClientEventType]: EnvelopeFromMap<ClientEventMap, K>;
}[ClientEventType];

export type ServerEnvelope = {
  [K in ServerEventType]: EnvelopeFromMap<ServerEventMap, K>;
}[ServerEventType];

export function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseWireEnvelope(raw: string): { type: string; payload?: unknown } | null {
  try {
    const parsed = JSON.parse(raw) as { type?: unknown; payload?: unknown };
    if (!parsed || typeof parsed.type !== 'string' || !parsed.type || parsed.type.length > 64) {
      return null;
    }
    if ('payload' in parsed) {
      return { type: parsed.type, payload: parsed.payload };
    }
    return { type: parsed.type };
  } catch {
    return null;
  }
}

const CLIENT_EVENT_TYPES: ReadonlySet<string> = new Set([
  'join-room',
  'chat-message',
  'chess-move',
  'reset-game',
  'request-undo',
  'request-reset',
  'request-swap',
  'request-draw',
  'request-ice-servers',
  'resign',
  'claim-win',
  'create-agent-invite',
  'cancel-agent-invite',
  'stop-game',
  'action-response',
  'offer',
  'answer',
  'ice-candidate',
  'match-ready',
]);

const SERVER_EVENT_TYPES: ReadonlySet<string> = new Set([
  'connected',
  'room-state',
  'user-joined',
  'user-left',
  'seat-updated',
  'chat-message',
  'chat-history',
  'chess-move',
  'move-accepted',
  'move-rejected',
  'reset-game',
  'action-requested',
  'action-resolved',
  'offer',
  'answer',
  'ice-candidate',
  'ice-servers',
  'match-check',
  'match-found',
  'agent-invite',
  'error',
]);

export function isClientEventType(type: string): type is ClientEventType {
  return CLIENT_EVENT_TYPES.has(type);
}

export function isServerEventType(type: string): type is ServerEventType {
  return SERVER_EVENT_TYPES.has(type);
}

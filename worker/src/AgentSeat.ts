import { isAgentRole, isObjectRecord, type AgentRole } from '../../shared/realtimeProtocol';
import { isAgentSecret } from '../../shared/agentCode';
import { otherColor } from './chessRules';
import { SlidingWindowRateLimiter } from './rateLimiter';
import type { PlayerColor } from './types';

/** An agent that has not called for this long counts as gone, and its opponent may claim the win. */
export const AGENT_AWAY_MS = 15 * 60_000;
/** After this long without a call its opponent is told that the agent may have stopped. */
export const AGENT_QUIET_MS = 2 * 60_000;
/** A coach stops waiting for questions about a finished game once the player has been silent for this long. */
export const REVIEW_IDLE_MS = 10 * 60_000;
const RATE_WINDOW_MS = 60_000;
const MAX_CALLS_PER_WINDOW = 60;
export const DEFAULT_AGENT_NAME = 'AI agent';
/** Longer texts are cut: refusing one would cost the agent another turn. */
export const MAX_AGENT_MESSAGE_LENGTH = 1_000;
/** What the player wrote and the agent has yet to answer. The oldest makes way. */
const MAX_UNANSWERED_MESSAGES = 10;

/** `absent`: never joined, or gone. `quiet`: still counts as present, but may have stopped. */
export type AgentStatus = 'absent' | 'active' | 'quiet';

const SECRET_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const SECRET_LENGTH = 32;

interface UnansweredMessage {
  text: string;
  /** Part of an answer to a call. That answer may have been lost, so the message stays until the agent writes. */
  shown: boolean;
}

interface AgentSeatState {
  color: PlayerColor;
  role: AgentRole;
  secret: string;
  /** Identifies the player who invited the agent. Never sent to anyone. */
  inviter: string;
  name: string;
  /** Null until the agent has used the invite. */
  joinedAt: number | null;
  lastSeenAt: number;
  /** Since when it has been calling without a long break. */
  activeSince: number;
  messages: UnansweredMessage[];
  /** The player took moves back since the agent last moved: `new` until a call was answered since. */
  takeback: 'new' | 'shown' | null;
  /** When a coach learned that the game is over, or the player last wrote after that. Null while the game goes on. */
  reviewFrom: number | null;
  /** When it called in the last minute. Stored because the room sleeps while the agent waits. */
  calls: number[];
}

function createSecret(): string {
  const values = new Uint32Array(SECRET_LENGTH);
  globalThis.crypto.getRandomValues(values);
  return Array.from(values, (value) => SECRET_ALPHABET[value % SECRET_ALPHABET.length]).join('');
}

/** Compares without stopping at the first difference. */
export function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) {
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return difference === 0;
}

function normalizeAgentName(input: unknown): string {
  const trimmed = typeof input === 'string' ? input.replace(/\s+/g, ' ').trim() : '';
  return trimmed ? trimmed.slice(0, 32) : DEFAULT_AGENT_NAME;
}

/** What the agent wrote as it goes into the chat. Empty if there is nothing to show. */
export function normalizeAgentMessage(input: unknown): string {
  const trimmed = typeof input === 'string' ? input.trim() : '';
  return trimmed.length > MAX_AGENT_MESSAGE_LENGTH ? `${trimmed.slice(0, MAX_AGENT_MESSAGE_LENGTH - 1)}…` : trimmed;
}

function isUnansweredMessage(value: unknown): value is UnansweredMessage {
  return isObjectRecord(value) && typeof value.text === 'string' && typeof value.shown === 'boolean';
}

/**
 * A seat reserved for an AI agent. The agent plays over HTTP, so unlike a
 * person it has no socket: it counts as present while it keeps calling.
 */
export class AgentSeat {
  private readonly seat: AgentSeatState;
  /** Each seat has its own, so that one agent cannot use up the calls of the other. */
  private readonly limiter: SlidingWindowRateLimiter;

  private constructor(seat: AgentSeatState) {
    this.seat = seat;
    this.limiter = new SlidingWindowRateLimiter({
      maxRequests: MAX_CALLS_PER_WINDOW,
      windowMs: RATE_WINDOW_MS,
      timestamps: seat.calls,
    });
  }

  /** Reserves `color` for an agent of `inviter`, with a new secret. */
  static reserve(color: PlayerColor, role: AgentRole, inviter: string, now: number): AgentSeat {
    return new AgentSeat({
      color,
      role,
      secret: createSecret(),
      inviter,
      name: DEFAULT_AGENT_NAME,
      joinedAt: null,
      lastSeenAt: now,
      activeSince: now,
      messages: [],
      takeback: null,
      reviewFrom: null,
      calls: [],
    });
  }

  /** Null if there is no seat in what was stored. */
  static parse(stored: unknown): AgentSeat | null {
    if (!isObjectRecord(stored)) {
      return null;
    }
    const { color, secret, inviter, name, joinedAt, lastSeenAt, activeSince, messages, takeback, role, reviewFrom, calls } = stored;
    if ((color !== 'w' && color !== 'b') || !isAgentSecret(secret)
      || typeof name !== 'string' || (joinedAt !== null && typeof joinedAt !== 'number')
      || typeof lastSeenAt !== 'number') {
      return null;
    }
    return new AgentSeat({
      color,
      // Seats stored before there were coaches belong to opponents.
      role: isAgentRole(role) ? role : 'opponent',
      secret,
      // Seats stored before `inviter` existed belong to nobody.
      inviter: typeof inviter === 'string' ? inviter : '',
      name,
      joinedAt,
      lastSeenAt,
      activeSince: typeof activeSince === 'number' ? activeSince : lastSeenAt,
      // Seats stored before the agent could chat have none.
      messages: Array.isArray(messages) ? messages.filter(isUnansweredMessage) : [],
      takeback: takeback === 'new' || takeback === 'shown' ? takeback : null,
      reviewFrom: typeof reviewFrom === 'number' ? reviewFrom : null,
      calls: Array.isArray(calls) ? calls.filter((at) => typeof at === 'number') : [],
    });
  }

  /** Reads all seats of a room. Before there were exhibitions, a room stored its only one by itself. */
  static parseAll(stored: unknown): AgentSeat[] {
    return (Array.isArray(stored) ? stored : [stored]).flatMap((seat) => AgentSeat.parse(seat) ?? []);
  }

  serialize(): AgentSeatState {
    return this.seat;
  }

  /** The id the agent has in the room's user list, in move broadcasts and in the chat. */
  get userId(): string {
    return `agent-${this.seat.color}`;
  }

  get color(): PlayerColor {
    return this.seat.color;
  }

  get role(): AgentRole {
    return this.seat.role;
  }

  get secret(): string {
    return this.seat.secret;
  }

  get name(): string {
    return this.seat.name;
  }

  /** Whether this player invited the agent and so may see its secret. */
  isInvitedBy(inviter: string): boolean {
    return this.seat.inviter === inviter;
  }

  setRole(role: AgentRole): void {
    this.seat.role = role;
    if (role === 'exhibition') {
      // Nobody talks to the agents there.
      this.seat.messages = [];
    }
  }

  matches(secret: string): boolean {
    return sameSecret(this.seat.secret, secret);
  }

  /** Whether another call is within the limit. Counts it if so. */
  allowCall(now: number): boolean {
    return this.limiter.allow(now);
  }

  join(name: unknown, now: number): void {
    this.seat.name = normalizeAgentName(name);
    this.seat.joinedAt ??= now;
    this.seat.lastSeenAt = now;
    this.seat.activeSince = now;
  }

  touch(now: number): void {
    if (this.status(now) !== 'active') {
      this.seat.activeSince = now;
    }
    this.seat.lastSeenAt = now;
  }

  /** Keeps what the player wrote until the agent answers. */
  hear(text: string, now: number): void {
    this.seat.messages = [...this.seat.messages, { text, shown: false }].slice(-MAX_UNANSWERED_MESSAGES);
    this.seat.reviewFrom &&= now;
  }

  /** Whether the player wrote something that no call has been answered with yet. */
  hasNewMessages(): boolean {
    return this.seat.messages.some((message) => !message.shown);
  }

  /** The messages to answer a call with. */
  showMessages(): string[] {
    this.seat.messages.forEach((message) => { message.shown = true; });
    return this.seat.messages.map((message) => message.text);
  }

  /** The agent wrote something. That settles the messages it has been shown. */
  answerMessages(): void {
    this.seat.messages = this.seat.messages.filter((message) => !message.shown);
  }

  /** The player took moves back. An agent that has not joined knows of none. */
  noteTakeback(): void {
    if (this.hasJoined()) {
      this.seat.takeback = 'new';
    }
  }

  /** Whether the agent may still be thinking about a position that is gone. */
  hasUnseenTakeback(): boolean {
    return this.seat.takeback === 'new';
  }

  /** Whether to tell the agent about a take-back with the answer to a call. */
  showTakeback(): boolean {
    if (!this.seat.takeback) {
      return false;
    }
    this.seat.takeback = 'shown';
    return true;
  }

  /** The agent has moved in the position after the take-back. */
  settleTakeback(): void {
    this.seat.takeback = null;
  }

  /** Whether a coach has been told that the game is over. */
  isReviewing(): boolean {
    return !!this.seat.reviewFrom;
  }

  /** Whether a coach should go on talking about the finished game. Null if there is nothing to go over. */
  review(isOver: boolean, now: number): 'open' | 'closed' | null {
    if (!isOver || this.seat.role !== 'coach') {
      this.seat.reviewFrom = null;
      return null;
    }
    this.seat.reviewFrom ??= now;
    return now < this.seat.reviewFrom + REVIEW_IDLE_MS ? 'open' : 'closed';
  }

  hasJoined(): boolean {
    return this.seat.joinedAt !== null;
  }

  status(now: number): AgentStatus {
    if (!this.hasJoined() || now >= this.seat.lastSeenAt + AGENT_AWAY_MS) {
      return 'absent';
    }
    return now >= this.seat.lastSeenAt + AGENT_QUIET_MS ? 'quiet' : 'active';
  }

  /** Joined and heard from recently. */
  isPresent(now: number): boolean {
    return this.status(now) !== 'absent';
  }

  /**
   * Whether the room shows the agent as a player. In an exhibition it stays for good: nobody
   * takes its seat or claims the win, and people who come later want to know who played.
   */
  isListed(now: number): boolean {
    return this.isPresent(now) || (this.seat.role === 'exhibition' && this.hasJoined());
  }

  /**
   * How long this agent has been waiting for the other one, or null while that one keeps calling.
   * Counted from its own return, so that after a common break the first one back does not give up at once.
   */
  waitedFor(other: AgentSeat, now: number): number | null {
    if (other.status(now) === 'active') {
      return null;
    }
    const lastSeen = other.hasJoined() ? other.seat.lastSeenAt : 0;
    return now - Math.max(lastSeen, this.seat.activeSince);
  }

  /** When the status changes if the agent does not call again, or null. */
  statusEndsAt(now: number): number | null {
    const status = this.status(now);
    return status === 'absent' ? null : this.seat.lastSeenAt + (status === 'active' ? AGENT_QUIET_MS : AGENT_AWAY_MS);
  }

  swap(): void {
    this.seat.color = otherColor(this.seat.color);
  }
}

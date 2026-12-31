import { isObjectRecord } from '../../shared/realtimeProtocol';
import { isAgentSecret } from '../../shared/agentCode';
import type { PlayerColor } from './types';

/** An agent that has not called for this long counts as gone, and its opponent may claim the win. */
export const AGENT_AWAY_MS = 15 * 60_000;
/** After this long without a call its opponent is told that the agent may have stopped. */
export const AGENT_QUIET_MS = 2 * 60_000;
/** The id the agent has in the room's user list and in move broadcasts. */
export const AGENT_USER_ID = 'agent';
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
  secret: string;
  /** Identifies the player who invited the agent. Never sent to anyone. */
  inviter: string;
  name: string;
  /** Null until the agent has used the invite. */
  joinedAt: number | null;
  lastSeenAt: number;
  messages: UnansweredMessage[];
  /** The player took moves back since the agent last moved: `new` until a call was answered since. */
  takeback: 'new' | 'shown' | null;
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
 * The seat a player has reserved for an AI agent. The agent plays over HTTP,
 * so unlike a person it has no socket: it counts as present while it keeps calling.
 */
export class AgentSeat {
  private seat: AgentSeatState | null = null;

  hydrate(stored: unknown): void {
    this.seat = null;
    if (!isObjectRecord(stored)) {
      return;
    }
    const { color, secret, inviter, name, joinedAt, lastSeenAt, messages, takeback } = stored;
    if ((color === 'w' || color === 'b') && isAgentSecret(secret)
      && typeof name === 'string' && (joinedAt === null || typeof joinedAt === 'number')
      && typeof lastSeenAt === 'number') {
      this.seat = {
        color,
        secret,
        // Seats stored before `inviter` existed belong to nobody.
        inviter: typeof inviter === 'string' ? inviter : '',
        name,
        joinedAt,
        lastSeenAt,
        // Seats stored before the agent could chat have none.
        messages: Array.isArray(messages) ? messages.filter(isUnansweredMessage) : [],
        takeback: takeback === 'new' || takeback === 'shown' ? takeback : null,
      };
    }
  }

  serialize(): AgentSeatState | null {
    return this.seat;
  }

  get color(): PlayerColor | null {
    return this.seat?.color ?? null;
  }

  get secret(): string | null {
    return this.seat?.secret ?? null;
  }

  get name(): string {
    return this.seat?.name ?? DEFAULT_AGENT_NAME;
  }

  /** Whether this player invited the agent and so may see its secret. */
  isInvitedBy(inviter: string): boolean {
    return !!this.seat && this.seat.inviter === inviter;
  }

  /** Reserves `color` for an agent of `inviter` and returns the secret it will use. */
  reserve(color: PlayerColor, inviter: string, now: number): string {
    const secret = createSecret();
    this.seat = {
      color, secret, inviter, name: DEFAULT_AGENT_NAME, joinedAt: null, lastSeenAt: now, messages: [], takeback: null,
    };
    return secret;
  }

  matches(secret: string): boolean {
    return !!this.seat && sameSecret(this.seat.secret, secret);
  }

  join(name: unknown, now: number): void {
    if (this.seat) {
      this.seat.name = normalizeAgentName(name);
      this.seat.joinedAt ??= now;
      this.seat.lastSeenAt = now;
    }
  }

  touch(now: number): void {
    if (this.seat) {
      this.seat.lastSeenAt = now;
    }
  }

  /** Keeps what the player wrote until the agent answers. */
  hear(text: string): void {
    if (this.seat) {
      this.seat.messages = [...this.seat.messages, { text, shown: false }].slice(-MAX_UNANSWERED_MESSAGES);
    }
  }

  /** Whether the player wrote something that no call has been answered with yet. */
  hasNewMessages(): boolean {
    return !!this.seat?.messages.some((message) => !message.shown);
  }

  /** The messages to answer a call with. */
  showMessages(): string[] {
    this.seat?.messages.forEach((message) => { message.shown = true; });
    return this.seat?.messages.map((message) => message.text) ?? [];
  }

  /** The agent wrote something. That settles the messages it has been shown. */
  answerMessages(): void {
    if (this.seat) {
      this.seat.messages = this.seat.messages.filter((message) => !message.shown);
    }
  }

  /** The player took moves back. An agent that has not joined knows of none. */
  noteTakeback(): void {
    if (this.seat && this.hasJoined()) {
      this.seat.takeback = 'new';
    }
  }

  /** Whether the agent may still be thinking about a position that is gone. */
  hasUnseenTakeback(): boolean {
    return this.seat?.takeback === 'new';
  }

  /** Whether to tell the agent about a take-back with the answer to a call. */
  showTakeback(): boolean {
    if (!this.seat?.takeback) {
      return false;
    }
    this.seat.takeback = 'shown';
    return true;
  }

  /** The agent has moved in the position after the take-back. */
  settleTakeback(): void {
    if (this.seat) {
      this.seat.takeback = null;
    }
  }

  hasJoined(): boolean {
    return this.seat?.joinedAt != null;
  }

  status(now: number): AgentStatus {
    if (!this.hasJoined() || now >= this.seat!.lastSeenAt + AGENT_AWAY_MS) {
      return 'absent';
    }
    return now >= this.seat!.lastSeenAt + AGENT_QUIET_MS ? 'quiet' : 'active';
  }

  /** Joined and heard from recently. */
  isPresent(now: number): boolean {
    return this.status(now) !== 'absent';
  }

  /** When the status changes if the agent does not call again, or null. */
  statusEndsAt(now: number): number | null {
    const status = this.status(now);
    return status === 'absent' ? null : this.seat!.lastSeenAt + (status === 'active' ? AGENT_QUIET_MS : AGENT_AWAY_MS);
  }

  swap(): void {
    if (this.seat) {
      this.seat.color = this.seat.color === 'w' ? 'b' : 'w';
    }
  }

  clear(): void {
    this.seat = null;
  }
}

import { CLAIM_WAIT_MS, isObjectRecord } from '../../shared/realtimeProtocol';
import type { PlayerColor } from './types';

/** How long a dropped player's seat is kept from other people in the room. */
export const SEAT_HOLD_MS = 60_000;

export const COLORS: readonly PlayerColor[] = ['w', 'b'];

interface Seat {
  /** The owner's secret. Never send it to other clients. */
  token: string;
  /** When others may take the seat, or null while the owner is connected. */
  openFrom: number | null;
  /** When the owner last arrived or, if absent, went away. */
  since: number;
}

type Seats = Partial<Record<PlayerColor, Seat>>;

function parseSeats(value: unknown): Seats {
  const seats: Seats = {};
  if (!isObjectRecord(value)) {
    return seats;
  }
  for (const color of COLORS) {
    const seat = value[color];
    if (isObjectRecord(seat) && typeof seat.token === 'string'
      && (seat.openFrom === null || typeof seat.openFrom === 'number')) {
      // Seats stored before `since` existed count as dropped.
      const since = typeof seat.since === 'number' ? seat.since : (seat.openFrom ?? SEAT_HOLD_MS) - SEAT_HOLD_MS;
      seats[color] = { token: seat.token, openFrom: seat.openFrom, since };
    }
  }
  return seats;
}

/**
 * Remembers who owns each color across disconnects. An owner can return for as
 * long as nobody else has taken the seat; the hold only delays other people.
 */
export class SeatStore {
  private seats: Seats = {};

  /** Seats whose owner vanished without a close event (deploy, crash) start their hold now. */
  hydrate(stored: unknown, occupied: ReadonlySet<PlayerColor>, now: number): void {
    this.seats = parseSeats(stored);
    for (const color of COLORS) {
      const seat = this.seats[color];
      if (seat && seat.openFrom === null && !occupied.has(color)) {
        seat.openFrom = now + SEAT_HOLD_MS;
        seat.since = now;
      }
    }
  }

  serialize(): Seats {
    return this.seats;
  }

  owns(token: string | undefined, occupied: ReadonlySet<PlayerColor>): PlayerColor | null {
    return COLORS.find((color) => !!token && !occupied.has(color) && this.seats[color]?.token === token) ?? null;
  }

  /** `preferred` chooses between open seats. It never opens one. */
  claim(
    token: string | undefined,
    occupied: ReadonlySet<PlayerColor>,
    now: number,
    preferred?: PlayerColor,
  ): PlayerColor | null {
    const open = COLORS.filter((candidate) => !occupied.has(candidate) && this.isOpen(candidate, now));
    const color = this.owns(token, occupied)
      ?? open.find((candidate) => candidate === preferred)
      ?? open[0]
      ?? null;
    if (color) {
      this.assign(color, token, now);
    }
    return color;
  }

  /** `left` tells that the owner chose to go. A dropped connection keeps the seat for a while. */
  vacate(color: PlayerColor, now: number, left: boolean): void {
    const seat = this.seats[color];
    if (seat) {
      seat.openFrom = left ? now : now + SEAT_HOLD_MS;
      seat.since = now;
    }
  }

  /** How long the owner has been away, or null while present. */
  awayMs(color: PlayerColor, now: number): number | null {
    const seat = this.seats[color];
    return seat && seat.openFrom !== null ? now - seat.since : null;
  }

  /**
   * When `color` may claim the win over an absent opponent, or null if the
   * opponent is present or never came. An opponent who chose to leave gives it
   * up at once. Otherwise the claimant must have waited in the room, so that
   * after a common outage the first one back does not simply win.
   */
  claimableFrom(color: PlayerColor): number | null {
    const absent = this.seats[color === 'w' ? 'b' : 'w'];
    if (!absent || absent.openFrom === null) {
      return null;
    }
    const seatedSince = this.seats[color]?.since ?? 0;
    const left = absent.openFrom <= absent.since;
    return left && seatedSince <= absent.since
      ? absent.since
      : Math.max(absent.since, seatedSince) + CLAIM_WAIT_MS;
  }

  swap(): void {
    this.seats = { w: this.seats.b, b: this.seats.w };
  }

  clear(): void {
    this.seats = {};
  }

  /** The next moment an empty seat becomes available to a waiting spectator. */
  nextOpening(occupied: ReadonlySet<PlayerColor>, now: number): number | null {
    const openings = COLORS
      .filter((color) => !occupied.has(color))
      .map((color) => this.seats[color]?.openFrom ?? now);
    return openings.length > 0 ? Math.min(...openings) : null;
  }

  /** Nobody sits there and no absent owner is holding it. */
  isFree(color: PlayerColor, occupied: ReadonlySet<PlayerColor>, now: number): boolean {
    return !occupied.has(color) && this.isOpen(color, now);
  }

  private isOpen(color: PlayerColor, now: number): boolean {
    const seat = this.seats[color];
    return !seat || (seat.openFrom !== null && seat.openFrom <= now);
  }

  private assign(color: PlayerColor, token: string | undefined, now: number): void {
    if (token) {
      this.seats[color] = { token, openFrom: null, since: now };
    } else {
      delete this.seats[color];
    }
  }
}

import { isObjectRecord } from '../../shared/realtimeProtocol';
import type { PlayerColor } from './types';

/** How long a dropped player's seat is kept from other people in the room. */
export const SEAT_HOLD_MS = 60_000;

const COLORS: readonly PlayerColor[] = ['w', 'b'];

interface Seat {
  /** The owner's secret. Never send it to other clients. */
  token: string;
  /** When others may take the seat, or null while the owner is connected. */
  openFrom: number | null;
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
      seats[color] = { token: seat.token, openFrom: seat.openFrom };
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
      this.assign(color, token);
    }
    return color;
  }

  vacate(color: PlayerColor, openFrom: number): void {
    const seat = this.seats[color];
    if (seat) {
      seat.openFrom = openFrom;
    }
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

  private isOpen(color: PlayerColor, now: number): boolean {
    const seat = this.seats[color];
    return !seat || (seat.openFrom !== null && seat.openFrom <= now);
  }

  private assign(color: PlayerColor, token: string | undefined): void {
    if (token) {
      this.seats[color] = { token, openFrom: null };
    } else {
      delete this.seats[color];
    }
  }
}

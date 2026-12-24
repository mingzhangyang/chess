import { isObjectRecord, isTimeControl, type ClockSnapshot, type TimeControl } from '../../shared/realtimeProtocol';
import type { PlayerColor } from './types';

/** Remaining time per side. The side to move uses its own from `turnStartedAt` on. */
export interface GameClock extends TimeControl {
  w: number;
  b: number;
  /** Null while nobody's time is running: before both first moves and after the game. */
  turnStartedAt: number | null;
}

export function createClock({ initialMs, incrementMs }: TimeControl): GameClock {
  return { initialMs, incrementMs, w: initialMs, b: initialMs, turnStartedAt: null };
}

export function parseClock(value: unknown): GameClock | null {
  if (!isObjectRecord(value) || !isTimeControl(value)) {
    return null;
  }
  const { w, b, turnStartedAt } = value as Record<string, unknown>;
  if (typeof w !== 'number' || typeof b !== 'number' || (turnStartedAt !== null && typeof turnStartedAt !== 'number')) {
    return null;
  }
  return { initialMs: value.initialMs, incrementMs: value.incrementMs, w, b, turnStartedAt };
}

/** Charges the thinking time of `turn` up to now and stops the clock. */
export function stopClock(clock: GameClock, turn: PlayerColor, now: number): GameClock {
  if (clock.turnStartedAt === null) {
    return clock;
  }
  const elapsed = Math.max(0, now - clock.turnStartedAt);
  return { ...clock, [turn]: Math.max(0, clock[turn] - elapsed), turnStartedAt: null };
}

/** `mover` completed a move: charge the time used and grant the increment. */
export function pressClock(clock: GameClock, mover: PlayerColor, now: number): GameClock {
  if (clock.turnStartedAt === null) {
    return clock;
  }
  const stopped = stopClock(clock, mover, now);
  return { ...stopped, [mover]: stopped[mover] + clock.incrementMs };
}

/** The moment `turn` runs out of time, or null while the clock is stopped. */
export function flagFallsAt(clock: GameClock | null, turn: PlayerColor): number | null {
  return clock?.turnStartedAt == null ? null : clock.turnStartedAt + clock[turn];
}

export function snapshotClock(clock: GameClock, turn: PlayerColor, now: number): ClockSnapshot {
  const { initialMs, incrementMs, w, b } = stopClock(clock, turn, now);
  return { initialMs, incrementMs, w, b, running: clock.turnStartedAt === null ? null : turn };
}

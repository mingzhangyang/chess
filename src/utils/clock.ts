import type { ClockSnapshot, PlayerColor, TimeControl } from '../../shared/realtimeProtocol';

/** Minutes per player + seconds added per move. */
export const TIME_CONTROLS = ['3+2', '5+3', '10+5', '15+10', '30+0'] as const;

/** Show tenths, and warn, from here on. */
export const LOW_TIME_MS = 10_000;

/** The server's last word on the clock and when it arrived (`performance.now()`). */
export interface LiveClock {
  snapshot: ClockSnapshot;
  receivedAt: number;
}

export function parseTimeControl(option: string): TimeControl | undefined {
  const match = /^(\d+)\+(\d+)$/.exec(option);
  return match ? { initialMs: Number(match[1]) * 60_000, incrementMs: Number(match[2]) * 1_000 } : undefined;
}

export function remainingMs({ snapshot, receivedAt }: LiveClock, color: PlayerColor, now: number): number {
  const elapsed = snapshot.running === color ? now - receivedAt : 0;
  return Math.max(0, snapshot[color] - elapsed);
}

export function formatClock(ms: number): string {
  const low = ms < LOW_TIME_MS;
  // Round up: a clock at zero must mean the time is gone.
  const tenths = low ? Math.ceil(ms / 100) : Math.ceil(ms / 1_000) * 10;
  const totalSeconds = Math.floor(tenths / 10);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = String(totalSeconds % 60).padStart(2, '0') + (low ? `.${tenths % 10}` : '');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

import type { TimeControl } from '../../shared/realtimeProtocol';

/**
 * Usage events in the Worker log. They must never hold anything that points to
 * a person or a room: no names, tokens, session ids or room ids.
 */
export type UsageEvent =
  | { event: 'queue-entered'; timeControl: string; waiting: number }
  | { event: 'queue-matched'; timeControl: string; waitedMs: number }
  | { event: 'queue-left'; timeControl: string; waitedMs: number; reason: 'cancelled' | 'dropped' | 'queue-full' }
  | GameEvent & { matched: boolean; timeControl: string };

export type GameEvent =
  | { event: 'game-started' }
  | { event: 'player-away'; moves: number; reason: 'left' | 'dropped' }
  | { event: 'player-returned'; moves: number; awayMs: number }
  | { event: 'win-claimed'; moves: number };

export function logEvent(event: UsageEvent): void {
  console.log(JSON.stringify(event));
}

/** The same names the match queues use, such as "5+3". */
export function timeControlName(timeControl: TimeControl | null): string {
  return timeControl ? `${timeControl.initialMs / 60_000}+${timeControl.incrementMs / 1_000}` : 'unlimited';
}

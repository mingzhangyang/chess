import type { ROOM_GAME_KINDS, UsageCounter } from '../../shared/usage';
import type { GameEnd } from './types';

export type RoomGameKind = (typeof ROOM_GAME_KINDS)[number];

const STORAGE_KEY = 'usage-counted';
/** Ten moves by each side. */
const TEN_MOVES = 20;

/**
 * Counts how far the current game in a room comes: each step once, even if moves
 * are taken back or a player asks for the invite again.
 */
export class RoomUsage {
  /** What has been counted for the current game. Stored, because the room sleeps in between. */
  private counted: UsageCounter[] = [];

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly count: (counter: UsageCounter) => void,
    private readonly runInBackground: (work: Promise<unknown>) => void,
  ) {}

  async hydrate(): Promise<void> {
    this.counted = await this.storage.get<UsageCounter[]>(STORAGE_KEY) ?? [];
  }

  once(counter: UsageCounter): void {
    if (!this.counted.includes(counter)) {
      this.counted.push(counter);
      this.runInBackground(this.storage.put(STORAGE_KEY, this.counted));
      this.count(counter);
    }
  }

  /** `kind` is what the game would count as now. It keeps the kind it started as. */
  noteProgress(kind: RoomGameKind, moves: number, isFinished: boolean, result: GameEnd | undefined): void {
    const started = this.startedKind();
    if (!started && moves < 2) {
      return;
    }
    const playedKind = started ?? kind;
    this.once(`game-started/${playedKind}`);
    if (moves >= TEN_MOVES && playedKind.startsWith('agent-')) {
      this.once('agent/ten-moves');
    }
    // Someone gave up waiting or stopped it: that game was broken off.
    if (isFinished && result?.reason !== 'abandonment' && result?.reason !== 'stopped') {
      this.once(`game-finished/${playedKind}`);
    }
  }

  startOver(): void {
    if (this.counted.length > 0) {
      this.counted = [];
      this.runInBackground(this.storage.delete(STORAGE_KEY));
    }
  }

  private startedKind(): RoomGameKind | undefined {
    const prefix = 'game-started/';
    return this.counted.find((counter) => counter.startsWith(prefix))?.slice(prefix.length) as RoomGameKind | undefined;
  }
}

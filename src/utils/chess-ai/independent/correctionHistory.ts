/**
 * How far searches of positions with the same pawns and side to move ended
 * from the static evaluation, as a running average. Added to the static
 * evaluation, it repairs errors the evaluation makes throughout a structure.
 * Scores are from the searching side's view, so a table belongs to one search.
 */
import type { SearchPosition } from '../searchPosition';

/** The largest correction, in centipawns. */
export const CORRECTION_LIMIT = 64;
const GRAIN = 256;
const WEIGHT_SCALE = 256;
const SIZE = 16384;

export class CorrectionHistory {
  private readonly values = new Int32Array(SIZE * 2);

  private index(position: SearchPosition): number {
    return (position.pawnKey & (SIZE - 1)) * 2 + (position.sideToMove === 1 ? 0 : 1);
  }

  offset(position: SearchPosition): number { return (this.values[this.index(position)] / GRAIN) | 0; }

  /** A search of `depth` ended `error` centipawns above the uncorrected static evaluation. */
  update(position: SearchPosition, error: number, depth: number): void {
    const index = this.index(position);
    const target = Math.max(-CORRECTION_LIMIT, Math.min(CORRECTION_LIMIT, error)) * GRAIN;
    this.values[index] += (target - this.values[index]) * Math.min(16, depth + 1) / WEIGHT_SCALE;
  }
}

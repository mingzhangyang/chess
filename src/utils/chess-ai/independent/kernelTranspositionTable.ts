import type { SearchPosition } from '../searchPosition';

export const KERNEL_TT_DEFAULT_BITS = 20;
export const KERNEL_TT_ENTRY_BYTES = 16;

export const TT_EXACT = 1;
export const TT_LOWER = 2;
export const TT_UPPER = 3;

/** From this many plies without progress on, the position key also separates the clock, two plies at a time. */
const CLOCK_KEY_FROM = 70;

/**
 * The key words of the board alone (feature positionKey): move orders that
 * reach the same position share one entry, and positions below a null move
 * have one too. Unlike the history-aware key it ignores how often earlier
 * positions occurred, so the search must not take a score for a position
 * that already repeats, and a stored score can miss a repetition further on.
 */
export const positionKeyLow = (position: SearchPosition): number => position.positionHashLow;
export const positionKeyHigh = (position: SearchPosition): number => (position.halfmoveClock < CLOCK_KEY_FROM
  ? position.positionHashHigh
  : (position.positionHashHigh ^ Math.imul(position.halfmoveClock >> 1, 0x9e3779b1)) >>> 0);

/**
 * Transposition table of the independent kernel, private to one search (one
 * perspective and tuning). Same semantics as IndependentTranspositionTable:
 * each slot stores both 32-bit history-aware key words and is indexed by the
 * low bits of the first, so with the default 2^20 slots an unrelated position
 * probing an occupied slot matches with about 2^-44 probability (a
 * probabilistic guard, not an identity check). Replacement is depth-preferred,
 * and positions with incomplete history are never stored or probed. Each slot
 * is one 16-byte record in a single Int32Array:
 *
 *   [0] key low   [1] key high   [2] score
 *   [3] move key (bits 0..15) | depth (16..23) | flag (24..25, 0 = empty)
 *       | search generation (26..31)
 *
 * so a probe touches one cache line instead of six separate arrays. A table
 * kept across searches (same perspective and tuning) starts each search with
 * newSearch(): older entries stay usable, and any entry of an older
 * generation may be replaced, so stale deep results do not fill the table.
 */
export class KernelTranspositionTable {
  private readonly mask: number;
  private readonly slots: Int32Array;
  private generation = 0;
  /** Results of the last successful `probe`. */
  move = 0;
  score = 0;
  flag = 0;
  /** Depth and bound of that entry even when it is too shallow; `score` is set then too. */
  entryDepth = 0;
  entryFlag = 0;

  constructor(sizeBits = KERNEL_TT_DEFAULT_BITS) {
    if (!Number.isInteger(sizeBits) || sizeBits < 0 || sizeBits > 24) throw new Error('invalid table size');
    this.mask = 2 ** sizeBits - 1;
    this.slots = new Int32Array(2 ** sizeBits * 4);
  }

  /**
   * Empties every slot. Entries depend on one search's perspective and tuning,
   * so a table reused across searches is cleared, not reallocated.
   */
  clear(): void { this.slots.fill(0); }

  /** Start a search that reuses this table's entries; see the class comment. */
  newSearch(): void { this.generation = (this.generation + 1) & 63; }

  /** Filled slots, for tests. */
  occupiedSlotsForTesting(): number {
    let count = 0;
    for (let i = 3; i < this.slots.length; i += 4) if (((this.slots[i] >>> 24) & 3) !== 0) count += 1;
    return count;
  }

  /**
   * Returns whether `position` has an entry. On a hit, `move` is its best-move
   * key and `flag` is 0 when the entry is shallower than `depth` (the move is
   * still usable for ordering), otherwise its bound with `score`.
   */
  probe(position: SearchPosition, depth: number): boolean {
    if (!position.hasCompleteHistory) return false;
    return this.probeKey(position.transpositionKeyLow, position.transpositionKeyHigh, depth);
  }

  /** probe() for a position with complete history whose key words the caller already computed. */
  probeKey(low: number, high: number, depth: number): boolean {
    const base = (low & this.mask) << 2;
    const slots = this.slots;
    const meta = slots[base + 3];
    if (((meta >>> 24) & 3) === 0 || slots[base] !== (low | 0) || slots[base + 1] !== (high | 0)) return false;
    this.move = meta & 0xffff;
    this.entryDepth = (meta >>> 16) & 0xff;
    this.entryFlag = (meta >>> 24) & 3;
    this.score = slots[base + 2];
    this.flag = this.entryDepth < depth ? 0 : this.entryFlag;
    return true;
  }

  store(position: SearchPosition, depth: number, score: number, flag: number, moveKey: number): void {
    if (!position.hasCompleteHistory) return;
    this.storeKey(position.transpositionKeyLow, position.transpositionKeyHigh, depth, score, flag, moveKey);
  }

  /** store() for a position with complete history whose key words the caller already computed. */
  storeKey(low: number, high: number, depth: number, score: number, flag: number, moveKey: number): void {
    const base = (low & this.mask) << 2;
    const slots = this.slots;
    const meta = slots[base + 3];
    if (((meta >>> 24) & 3) !== 0 && (meta >>> 26) === this.generation && ((meta >>> 16) & 0xff) > depth) return;
    slots[base] = low;
    slots[base + 1] = high;
    slots[base + 2] = score;
    slots[base + 3] = (moveKey & 0xffff) | (Math.max(0, Math.min(255, depth)) << 16) | (flag << 24) | (this.generation << 26);
  }
}

/**
 * What the search remembers about quiet moves that caused cutoffs, for
 * ordering and reductions:
 *
 * - the from/to table, shared by both colors or (byColor) one per color;
 * - continuation history (continuation): the moved piece and its target after
 *   the opponent's last move and after our own last move.
 *
 * Without `gravity` a cutoff at depth d adds d * d, saturating at the limit.
 * With it the bonus is larger and every update pulls the value towards zero
 * in proportion to its size, so recent results outweigh old ones.
 */
import { movePiece, moveTo } from './moveCode';

export const HISTORY_LIMIT = 8000;
const NONE = -1;

export type QuietHistoryOptions = { byColor: boolean; gravity: boolean; continuation: boolean };

/** The tables of one search. */
export class QuietHistoryTables {
  readonly fromTo = new Int32Array(2 * 64 * 64);
  /** [opponent's | own last move][side to move][last moved piece, target][piece, target] */
  readonly replies: Int16Array;

  constructor(readonly options: Readonly<QuietHistoryOptions>) {
    this.replies = new Int16Array(options.continuation ? 2 * 2 * 384 * 384 : 0);
  }
}

/** One node's view of the tables. Each search frame has its own, because a child node must not change its parent's. */
export class QuietHistory {
  private readonly fromTo: Int32Array;
  private readonly replies: Int16Array;
  private readonly byColor: boolean;
  private readonly gravity: boolean;
  private readonly continuation: boolean;
  private sideOffset = 0;
  private replyBase = NONE;
  private followBase = NONE;

  constructor(tables: QuietHistoryTables) {
    this.fromTo = tables.fromTo;
    this.replies = tables.replies;
    ({ byColor: this.byColor, gravity: this.gravity, continuation: this.continuation } = tables.options);
  }

  /** Select the node's tables: the side to move, and the last move of the opponent and of this side (0: none). */
  enter(side: number, opponentMove: number, ownMove: number): void {
    const black = side === 1 ? 0 : 1;
    this.sideOffset = this.byColor ? black * 4096 : 0;
    if (!this.continuation) return;
    this.replyBase = opponentMove === 0 ? NONE : (black * 384 + pieceTarget(opponentMove)) * 384;
    this.followBase = ownMove === 0 ? NONE : ((2 + black) * 384 + pieceTarget(ownMove)) * 384;
  }

  /** History of a quiet move at the current node; up to three times HISTORY_LIMIT either way with continuation. */
  score(move: number): number {
    let score = this.fromTo[this.sideOffset + (move & 0xfff)];
    if (this.continuation) {
      const index = pieceTarget(move);
      if (this.replyBase !== NONE) score += this.replies[this.replyBase + index];
      if (this.followBase !== NONE) score += this.replies[this.followBase + index];
    }
    return score;
  }

  /** `move` caused a cutoff at `depth`; the first `failedCount` of `failed` were searched before it and did not. */
  update(move: number, depth: number, failed: ArrayLike<number>, failedCount: number): void {
    const bonus = this.gravity ? Math.min(1600, 40 * depth * depth + 60 * depth) : depth * depth;
    this.add(move, bonus);
    for (let i = 0; i < failedCount; i += 1) this.add(failed[i], -bonus);
  }

  private add(move: number, bonus: number): void {
    const index = this.sideOffset + (move & 0xfff);
    this.fromTo[index] = this.next(this.fromTo[index], bonus);
    if (!this.continuation) return;
    const target = pieceTarget(move);
    const replies = this.replies;
    if (this.replyBase !== NONE) replies[this.replyBase + target] = this.next(replies[this.replyBase + target], bonus);
    if (this.followBase !== NONE) replies[this.followBase + target] = this.next(replies[this.followBase + target], bonus);
  }

  private next(value: number, bonus: number): number {
    if (this.gravity) return value + bonus - ((value * Math.abs(bonus) / HISTORY_LIMIT) | 0);
    return Math.max(-HISTORY_LIMIT, Math.min(HISTORY_LIMIT, value + bonus));
  }
}

const pieceTarget = (move: number): number => (movePiece(move) - 1) * 64 + moveTo(move);

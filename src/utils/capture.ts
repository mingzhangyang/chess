import { Chess, type Color, type Move } from 'chess.js';
import { changedMove } from './fenHistoryReplay';

/** From the start of a move until the sliding piece hits the other one (see boardAppearance.css). */
export const HIT_MS = 85;

export interface Drop {
  from: string;
  to: string;
}

export interface TakenPiece extends Drop {
  /** Differs for each capture, also for two in a row on one square. */
  id: string;
  /** Where the taken piece stood. Differs from `to` when a pawn is taken in passing. */
  square: string;
  /** The taken piece as react-chessboard names it, such as `bP`. */
  piece: string;
  /** The side that took it. */
  by: Color;
  /** Milliseconds until it is hit. None when the other piece was dropped there instead of sliding. */
  hitAfter: number;
}

export interface TakenPieces {
  /** What the latest move took. */
  latest: TakenPiece | null;
  /** The pieces on their way off the board, by the side that took them. */
  leaving: Partial<Record<Color, TakenPiece>>;
}

export const NOTHING_TAKEN: TakenPieces = { latest: null, leaving: {} };

/** The one move that leads from a position to the next, if there is one. */
function findMove(before: string, after: string): Move | null {
  const request = changedMove(before, after);
  if (!request) return null;
  try {
    const move = new Chess(before).move(request);
    return move.after === after ? move : null;
  } catch {
    // Not a position or not a move of the rules, such as a board being set up.
    return null;
  }
}

/**
 * The taken pieces after the board went from a position to the next. A move lets those
 * of the other side go on. Anything else, such as undoing, puts them back at once.
 */
export function takeWithMove(taken: TakenPieces, before: string, after: string, drop: Drop | null): TakenPieces {
  const move = findMove(before, after);
  if (!move) return NOTHING_TAKEN;
  if (!move.captured) return { ...taken, latest: null };
  const { from, to, color: by } = move;
  const latest: TakenPiece = {
    id: after,
    from,
    to,
    square: move.isEnPassant() ? to[0] + from[1] : to,
    piece: (by === 'w' ? 'b' : 'w') + move.captured.toUpperCase(),
    by,
    hitAfter: drop?.from === from && drop.to === to ? 0 : HIT_MS,
  };
  return { latest, leaving: { ...taken.leaving, [by]: latest } };
}

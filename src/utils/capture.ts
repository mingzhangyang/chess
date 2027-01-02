import { Chess } from 'chess.js';
import { changedMove } from './fenHistoryReplay';

export interface Capture {
  from: string;
  to: string;
  /** Where the taken piece stood. Differs from `to` when a pawn is taken in passing. */
  square: string;
  /** The taken piece as react-chessboard names it, such as `bP`. */
  piece: string;
}

/** What is taken by the one move that leads from a position to the next, if anything. */
export function findCapture(before: string, after: string): Capture | null {
  const request = changedMove(before, after);
  if (!request) return null;
  try {
    const move = new Chess(before).move(request);
    if (!move.captured || move.after !== after) return null;
    return {
      from: move.from,
      to: move.to,
      square: move.isEnPassant() ? move.to[0] + move.from[1] : move.to,
      piece: (move.color === 'w' ? 'b' : 'w') + move.captured.toUpperCase(),
    };
  } catch {
    // Not a position or not a move of the rules, such as a board being set up.
    return null;
  }
}

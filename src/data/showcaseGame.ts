// The famous game that plays on the lobby board. Squares instead of SAN, so that the
// lobby needs no chess.js; tests/client/showcaseGame.test.ts checks them against the record.
import { piecesFromFen, type PlacedPiece } from '../utils/boardPieces';

export const SHOWCASE_GAME_ID = 'opera-1858';

/** From and to squares of every halfmove. Castling adds the rook's own move. */
export const SHOWCASE_MOVES: readonly string[] = [
  'e2e4', 'e7e5', 'g1f3', 'd7d6', 'd2d4', 'c8g4', 'd4e5', 'g4f3', 'd1f3', 'd6e5', 'f1c4', 'g8f6',
  'f3b3', 'd8e7', 'b1c3', 'c7c6', 'c1g5', 'b7b5', 'c3b5', 'c6b5', 'c4b5', 'b8d7', 'e1c1a1d1', 'a8d8',
  'd1d7', 'd8d7', 'h1d1', 'e7e6', 'b5d7', 'f6d7', 'b3b8', 'd7b8', 'd1d8',
];

export interface ShowcasePiece extends PlacedPiece {
  /** The square the piece started on. It never changes, so the piece can slide. */
  id: string;
  /** Stays in the list, on the square where it was taken, to fade out. */
  captured: boolean;
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

/** Every piece of the game after the given number of halfmoves. */
export function showcasePieces(ply: number): ShowcasePiece[] {
  const pieces = piecesFromFen(START_FEN).map((piece) => ({ ...piece, id: piece.square, captured: false }));
  const on = (square: string) => pieces.find((piece) => !piece.captured && piece.square === square);
  for (const move of SHOWCASE_MOVES.slice(0, ply)) {
    for (const [from, to] of move.match(/.{4}/g)!.map((step) => [step.slice(0, 2), step.slice(2)])) {
      const mover = on(from);
      const victim = on(to);
      if (victim) victim.captured = true;
      if (mover) mover.square = to;
    }
  }
  return pieces;
}

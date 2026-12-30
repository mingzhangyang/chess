// Pure: the lobby draws positions without loading chess.js (type imports only).
import type { Color, PieceSymbol } from 'chess.js';

export interface PlacedPiece {
  square: string;
  color: Color;
  type: PieceSymbol;
}

/** The pieces of a FEN, from a8 to h1. */
export function piecesFromFen(fen: string): PlacedPiece[] {
  return fen.split(' ')[0].split('/').flatMap((rank, row) => {
    let file = 0;
    const pieces: PlacedPiece[] = [];
    for (const symbol of rank) {
      const empty = Number(symbol);
      if (empty) {
        file += empty;
        continue;
      }
      const type = symbol.toLowerCase() as PieceSymbol;
      pieces.push({ square: 'abcdefgh'[file] + (8 - row), color: type === symbol ? 'b' : 'w', type });
      file += 1;
    }
    return pieces;
  });
}

/** Column and row of a square, counted from the top left of the board as shown. */
export function squarePosition(square: string, bottom: Color): { column: number; row: number } {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return bottom === 'w' ? { column: file, row: 7 - rank } : { column: 7 - file, row: rank };
}

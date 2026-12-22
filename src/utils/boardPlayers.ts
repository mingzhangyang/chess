import type { Color, Move, PieceSymbol } from 'chess.js';

export type Captures = Record<Color, PieceSymbol[]>;
const points = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// Count the position, not the captures. Promotions and custom starts change the balance.
export function materialBalance(fen: string): number {
  let balance = 0;
  for (const piece of fen.split(' ')[0]) {
    const type = piece.toLowerCase() as PieceSymbol;
    if (points[type]) balance += (type === piece ? -1 : 1) * points[type];
  }
  return balance;
}

export function capturesFromMoves(moves: readonly Move[]): Captures {
  const captures: Captures = { w: [], b: [] };
  for (const move of moves) {
    if (move.captured) captures[move.color].push(move.captured);
  }
  return captures;
}

// A synchronized game is loaded from FEN without chess.js move history.
// Only the non-moving side can lose a piece, including on a promotion capture.
export function capturesFromFens(fens: readonly string[]): Captures {
  const captures: Captures = { w: [], b: [] };
  for (let i = 1; i < fens.length; i++) {
    const [before, side] = fens[i - 1].split(' ');
    const after = fens[i].split(' ')[0];
    if (side !== 'w' && side !== 'b') continue;
    for (const type of ['p', 'n', 'b', 'r', 'q'] as const) {
      const victim = side === 'w' ? type : type.toUpperCase();
      if (before.split(victim).length > after.split(victim).length) {
        captures[side].push(type);
        break;
      }
    }
  }
  return captures;
}

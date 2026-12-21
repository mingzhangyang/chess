import { Chess } from 'chess.js';
import { getGameStartFen } from './gameStartFen';

export const cloneGameWithHistory = (sourceGame: Chess): Chess => {
  const clone = new Chess(getGameStartFen(sourceGame));
  const moves = sourceGame.history();

  try {
    for (const move of moves) {
      const appliedMove = clone.move(move);
      if (!appliedMove) {
        clone.load(sourceGame.fen());
        break;
      }
    }
  } catch {
    clone.load(sourceGame.fen());
  }

  return clone;
};

// Type-only: the lobby's saved-game module may import this file, and the
// chess.js runtime must stay out of the initial bundle.
import type { Chess } from 'chess.js';

/**
 * The FEN a game was loaded from, or undefined when it began from the standard
 * position. chess.js records it in the SetUp/FEN headers and keeps it across
 * moves and undo, so no replay is needed.
 */
export const getGameStartFen = (game: Chess): string | undefined => game.getHeaders().FEN || undefined;

/** The fullmove number a game starting from `fen` begins at, and whether Black moves first. */
export const getFenMoveCounter = (fen: string | undefined): { firstMoveNumber: number; startsWithBlack: boolean } => {
  const fields = fen?.split(' ') ?? [];
  const fullmove = Number(fields[5]);
  return {
    firstMoveNumber: Number.isInteger(fullmove) && fullmove > 0 ? fullmove : 1,
    startsWithBlack: fields[1] === 'b',
  };
};

// Pure: the lobby lists the length of every famous game without loading chess.js.
import type { FamousGame } from '../data/famousGames';
import { getFamousPosition } from '../data/famousPositions';
import { getFenMoveCounter } from './gameStartFen';

const countMoves = (san: string | undefined) => san?.trim() ? san.trim().split(/\s+/).length : 0;

/** The move number of the last move played in a famous game. */
export function famousGameLength(game: FamousGame): number {
  // A record with an opening starts from the standard position.
  const { firstMoveNumber, startsWithBlack } = game.opening
    ? { firstMoveNumber: 1, startsWithBlack: false }
    : getFenMoveCounter(getFamousPosition(game.id)?.fen);
  const halfmoves = countMoves(game.opening) + countMoves(game.continuation);
  return firstMoveNumber + Math.floor((halfmoves - 1 + (startsWithBlack ? 1 : 0)) / 2);
}

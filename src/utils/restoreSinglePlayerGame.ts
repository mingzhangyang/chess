import { Chess, type Move } from 'chess.js';
import { isGameOver } from './gameResult';
import type { LastMove } from './moveHighlights';
import type { SavedSinglePlayerGame } from './singlePlayerSavedGame';

export interface RestoredSinglePlayerGame {
  game: Chess;
  moves: Move[];
  lastMove: LastMove | null;
  playerColor: 'w' | 'b';
}

/** Replays a saved game; null if the start FEN or any move is illegal, or the game is over. */
export function restoreSavedSinglePlayerGame(
  saved: Pick<SavedSinglePlayerGame, 'moves' | 'playerColor' | 'startFen'>,
): RestoredSinglePlayerGame | null {
  let game: Chess;
  const moves: Move[] = [];
  try {
    game = new Chess(saved.startFen);
    for (const move of saved.moves) {
      moves.push(game.move(move));
    }
  } catch {
    return null;
  }
  if (moves.length === 0 || isGameOver(game)) return null;

  const last = moves.at(-1);
  return {
    game,
    moves,
    lastMove: last ? { from: last.from, to: last.to } : null,
    playerColor: saved.playerColor,
  };
}

// Read by the eagerly loaded lobby: keep the chess.js runtime out of this
// module (type imports only) so it stays out of the initial bundle.
import type { Chess } from 'chess.js';
import { isGameOver } from './gameResult';
import { getFenMoveCounter, getGameStartFen } from './gameStartFen';

export const SINGLE_PLAYER_SAVED_GAME_KEY = 'single-player-saved-game';
/**
 * 2 added `startFen` and `positionId`. Version 1 saves (always from the
 * standard start) stay readable.
 */
const SAVED_GAME_VERSION = 2;
const READABLE_VERSIONS = [1, SAVED_GAME_VERSION];
const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert', 'grandmaster', 'wcd', 'custom'];
// Longest legal FEN is well under 100 characters; the AI protocol caps it at 128.
const MAX_START_FEN_LENGTH = 128;

export interface SavedSinglePlayerGame {
  version: number;
  difficulty: string;
  playerColor: 'w' | 'b';
  /** SAN moves from `startFen`, or from the standard start position when it is absent. */
  moves: string[];
  savedAt: number;
  /** FEN the game began from; absent for a standard game. */
  startFen?: string;
  /** Id of the famous position the game began from, to show its name and goal. */
  positionId?: string;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** localStorage, or null when the browser blocks it (privacy modes, SSR). */
export function getBrowserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Saves an unfinished game; a fresh or finished game clears the entry. */
export function persistSinglePlayerGame(
  storage: StorageLike | null,
  game: Chess,
  difficulty: string,
  playerColor: 'w' | 'b',
  now: number = Date.now(),
  positionId?: string,
): boolean {
  if (!storage) return false;
  try {
    const moves = game.history();
    if (moves.length === 0 || isGameOver(game)) {
      storage.removeItem(SINGLE_PLAYER_SAVED_GAME_KEY);
      return false;
    }
    const startFen = getGameStartFen(game);
    const saved: SavedSinglePlayerGame = {
      version: SAVED_GAME_VERSION,
      difficulty,
      playerColor,
      moves,
      savedAt: now,
      ...(startFen === undefined ? {} : { startFen }),
      ...(positionId === undefined ? {} : { positionId }),
    };
    storage.setItem(SINGLE_PLAYER_SAVED_GAME_KEY, JSON.stringify(saved));
    return true;
  } catch {
    // Saving is a convenience; quota or privacy errors must not break play.
    return false;
  }
}

function isSavedSinglePlayerGame(value: unknown): value is SavedSinglePlayerGame {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return READABLE_VERSIONS.includes(candidate.version as number)
    && typeof candidate.difficulty === 'string'
    && DIFFICULTIES.includes(candidate.difficulty)
    && (candidate.playerColor === 'w' || candidate.playerColor === 'b')
    && Array.isArray(candidate.moves)
    && candidate.moves.length > 0
    && candidate.moves.every((move) => typeof move === 'string')
    && typeof candidate.savedAt === 'number'
    && (candidate.startFen === undefined
      || (typeof candidate.startFen === 'string'
        && candidate.startFen.length > 0
        && candidate.startFen.length <= MAX_START_FEN_LENGTH))
    && (candidate.positionId === undefined || typeof candidate.positionId === 'string');
}

/**
 * The fullmove number the next move will have, from the start FEN's counter
 * (1 when the game began from the standard position).
 */
export function getSavedGameMoveNumber(saved: SavedSinglePlayerGame): number {
  const { firstMoveNumber, startsWithBlack } = getFenMoveCounter(saved.startFen);
  return firstMoveNumber + Math.floor((saved.moves.length + (startsWithBlack ? 1 : 0)) / 2);
}

/**
 * Returns the saved entry if it is well-formed. Move legality is checked when
 * the game is restored, since that needs the chess.js runtime.
 */
export function readSavedSinglePlayerGame(storage: StorageLike | null): SavedSinglePlayerGame | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SINGLE_PLAYER_SAVED_GAME_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isSavedSinglePlayerGame(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

import { Chess, type Move } from 'chess.js';
import type { FamousGame } from '../data/famousGames';
import { getFamousPosition } from '../data/famousPositions';

/** A famous game replayed: the player guesses their own moves from `startPly` up to `endPly`. */
export interface GuessGame {
  moves: readonly Move[];
  startPly: number;
  endPly: number;
  playerColor: 'w' | 'b';
}

export interface GuessState {
  /** Moves on the board so far, counted from the start of the record. */
  ply: number;
  /** Moves found without a wrong try or a hint. */
  firstTry: number;
  missed: boolean;
  hinted: boolean;
  /** The last legal move that differs from the game, in SAN. */
  wrongMove: string | null;
}

export type GuessAction =
  | { type: 'guess'; from: string; to: string }
  | { type: 'reply' }
  | { type: 'hint' }
  | { type: 'restart' };

export function loadGuessGame(record: FamousGame): GuessGame {
  const position = getFamousPosition(record.id);
  if (!position) throw new Error(`No position for the famous game ${record.id}`);
  const opening = record.opening?.split(' ') ?? [];
  const game = new Chess(record.opening ? undefined : position.fen);
  const moves = [...opening, ...record.continuation.split(' ')].map((san) => game.move(san));
  return {
    moves,
    startPly: opening.length,
    // The player moves first, and the last guess needs no reply.
    endPly: opening.length + record.guesses * 2 - 1,
    playerColor: position.playerColor,
  };
}

export const createGuessState = (guess: GuessGame): GuessState => ({
  ply: guess.startPly, firstTry: 0, missed: false, hinted: false, wrongMove: null,
});

export const isGuessComplete = (guess: GuessGame, state: GuessState): boolean => state.ply >= guess.endPly;

export function guessReducer(guess: GuessGame, state: GuessState, action: GuessAction): GuessState {
  if (action.type === 'restart') return createGuessState(guess);
  if (isGuessComplete(guess, state)) return state;

  const expected = guess.moves[state.ply];
  const advance = (firstTry: number): GuessState => ({
    ply: state.ply + 1, firstTry, missed: false, hinted: false, wrongMove: null,
  });
  if (expected.color !== guess.playerColor) return action.type === 'reply' ? advance(state.firstTry) : state;

  switch (action.type) {
    case 'guess': {
      if (action.from === expected.from && action.to === expected.to) {
        return advance(state.firstTry + (state.missed ? 0 : 1));
      }
      const tried = new Chess(expected.before).moves({ verbose: true })
        .find((move) => move.from === action.from && move.to === action.to);
      return tried ? { ...state, missed: true, wrongMove: tried.san } : state;
    }
    case 'hint':
      return state.hinted ? advance(state.firstTry) : { ...state, missed: true, hinted: true, wrongMove: null };
    case 'reply':
      return state;
  }
}

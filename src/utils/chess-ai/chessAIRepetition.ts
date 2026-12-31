import type { Chess, Move } from 'chess.js';
import { getGameStartFen } from '../gameStartFen';

export type AiHistoryWindow = {
  history: string[];
  historyStartFen?: string;
  /** True only when moves after the last irreversible move were omitted. */
  historyTruncated: boolean;
};

export const MAX_REPETITION_HISTORY_LENGTH = 512;

const toUci = (move: Pick<Move, 'from' | 'to' | 'promotion'>): string =>
  `${move.from}${move.to}${move.promotion ?? ''}`;

const castlingRights = (fen: string): string => fen.split(' ')[2] ?? '';

/** No position from before `move` can occur again after it. */
const isIrreversible = (move: Move): boolean => move.piece === 'p'
  || move.captured !== undefined
  || move.isKingsideCastle()
  || move.isQueensideCastle()
  || castlingRights(move.before) !== castlingRights(move.after);

export const getAiHistoryWindow = (
  game: Chess,
  maxLength = MAX_REPETITION_HISTORY_LENGTH,
): AiHistoryWindow => {
  const history = game.history({ verbose: true }) as Move[];
  const limit = Number.isFinite(maxLength)
    ? Math.max(1, Math.floor(maxLength))
    : MAX_REPETITION_HISTORY_LENGTH;
  // A game loaded from a FEN must name it: the worker replays the history
  // from the standard position unless told otherwise.
  const gameStartFen = getGameStartFen(game);
  if (history.length <= limit) {
    return {
      history: history.map(toUci),
      ...(gameStartFen === undefined ? {} : { historyStartFen: gameStartFen }),
      historyTruncated: false,
    };
  }

  let relevantStart = history.length;
  while (relevantStart > 0 && !isIrreversible(history[relevantStart - 1])) relevantStart -= 1;
  const startIndex = history.length - relevantStart <= limit
    ? relevantStart
    : history.length - limit;
  const historyStartFen = startIndex < history.length
    ? history[startIndex].before
    : history[history.length - 1].after;

  // Positions before the last irreversible move can never occur again, so
  // omitting them leaves the repetition history complete.
  return {
    history: history.slice(startIndex).map(toUci),
    historyStartFen,
    historyTruncated: startIndex > relevantStart,
  };
};

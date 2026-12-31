/**
 * The TypeScript engine around its search: tuning and time limits, the moves
 * that need no search (Easy, the opening books) and the choice among the
 * searched moves. The search itself is chess-ai/independent.
 */
import { Chess, type Move } from 'chess.js';
import { TS_DEPTH_COMPLETION_FACTOR, TS_SEARCH_TIME_MS, isStockfishDifficulty } from './aiWorkerPolicy';
import { pickEasyMove } from './chess-ai/chessAIEasy';
import { getCommittedOpeningMove, getOpeningBookMove, resetOpeningState, selectCommittedLine } from './chess-ai/chessAIOpeningRuntime';
import { DEFAULT_AI_TUNING, type AiStyle, type AiTuning } from './chess-ai/chessAITuning';

export type { AiStyle, AiTuning } from './chess-ai/chessAITuning';
export { DEFAULT_AI_TUNING } from './chess-ai/chessAITuning';
export { getLastSearchDiagnostics, type SearchDiagnostics } from './chess-ai/chessAISearchDiagnostics';
export { resetOpeningState } from './chess-ai/chessAIOpeningRuntime';

const AI_STYLES: readonly AiStyle[] = ['aggressive', 'defensive', 'balanced'];

/** The default tuning with `overrides`; values out of range fall back or are clamped. */
export const resolveAiTuning = (overrides: Partial<AiTuning> = {}): AiTuning => {
  const defaults = DEFAULT_AI_TUNING;
  const candidate = { ...defaults, ...overrides };
  const atLeast = (key: Exclude<keyof AiTuning, 'openingBookEnabled' | 'aiStyle'>, min: number): number =>
    (Number.isFinite(candidate[key]) ? Math.max(min, candidate[key]) : defaults[key]);
  const hardOpeningBand = atLeast('hardOpeningBand', 1);
  return {
    backtrackPenalty: atLeast('backtrackPenalty', 0),
    openingBookEnabled: Boolean(candidate.openingBookEnabled),
    openingBookMaxPly: Math.floor(atLeast('openingBookMaxPly', 0)),
    hardBand: atLeast('hardBand', 1),
    hardOpeningBand,
    hardOpeningFallbackBand: Math.max(hardOpeningBand, atLeast('hardOpeningFallbackBand', 1)),
    hardCandidateCap: Math.floor(atLeast('hardCandidateCap', 1)),
    mediumBand: atLeast('mediumBand', 1),
    mediumNoise: atLeast('mediumNoise', 0),
    aiStyle: AI_STYLES.includes(candidate.aiStyle) ? candidate.aiStyle : defaults.aiStyle,
  };
};

// --- Time Management ---
const MAX_SEARCH_TIME_LIMIT_MS = 20_000;
export const SEARCH_FINALIZATION_RESERVE_MS = 25;
export const resolveSearchTimeLimit = (difficulty: string, requested?: number): number => {
  const fallback = TS_SEARCH_TIME_MS[difficulty] ?? 1000;
  if (typeof requested !== 'number' || !Number.isFinite(requested) || requested <= 0) {
    return fallback;
  }
  return Math.min(MAX_SEARCH_TIME_LIMIT_MS, Math.max(1, Math.floor(requested)));
};
/**
 * softMs: no new depth starts after it. hardMs: the depth in progress is
 * aborted at it. A default budget may overrun to finish the current depth;
 * an explicit caller limit (e.g. the Stockfish fallback) is a hard limit.
 */
export const resolveSearchDeadlinesMs = (
  difficulty: string,
  requested?: number,
): { softMs: number; hardMs: number } => {
  const softMs = resolveSearchTimeLimit(difficulty, requested);
  const isExplicit = typeof requested === 'number' && Number.isFinite(requested) && requested > 0;
  return { softMs, hardMs: isExplicit ? softMs : softMs * TS_DEPTH_COMPLETION_FACTOR };
};
export const resolveSearchBudgetMs = (timeLimitMs: number): number => {
  if (!Number.isFinite(timeLimitMs)) return 1;
  return Math.max(1, Math.floor(timeLimitMs) - SEARCH_FINALIZATION_RESERVE_MS);
};

export const hasStandardOpeningProvenance = (game: Chess): boolean => {
  const history = game.history({ verbose: true }) as Move[];
  const replay = new Chess();
  try {
    for (const move of history) {
      replay.move({ from: move.from, to: move.to, promotion: move.promotion });
    }
  } catch {
    return false;
  }
  return replay.fen() === game.fen();
};

export const pickMoveFromTopBand = <M>(
  scoredMoves: Array<{ move: M; score: number }>,
  difficulty: string,
  openingPhase: boolean,
  tuning: AiTuning,
  random: () => number = Math.random,
): M => {
  scoredMoves.sort((a, b) => b.score - a.score);
  if (isStockfishDifficulty(difficulty)) {
    return scoredMoves[0].move;
  }

  const bestScore = scoredMoves[0].score;
  const band = difficulty === 'hard'
    ? (openingPhase ? tuning.hardOpeningBand : tuning.hardBand)
    : tuning.mediumBand;
  let topBandMoves = scoredMoves.filter(({ score }) => score >= bestScore - band);

  if (difficulty === 'hard' && openingPhase && topBandMoves.length === 1 && scoredMoves.length > 1) {
    const fallbackPool = scoredMoves
      .filter(({ score }) => score >= bestScore - tuning.hardOpeningFallbackBand)
      .slice(0, 4);
    if (fallbackPool.length > 1) {
      topBandMoves = fallbackPool;
    }
  }

  if (topBandMoves.length === 1) {
    return topBandMoves[0].move;
  }

  if (difficulty === 'medium') {
    const weightedPool = topBandMoves
      .map((candidate, index) => ({
        candidate,
        weight: Math.max(1, topBandMoves.length - index),
      }));

    const totalWeight = weightedPool.reduce((sum, entry) => sum + entry.weight, 0);
    let threshold = random() * totalWeight;
    for (let i = 0; i < weightedPool.length; i += 1) {
      threshold -= weightedPool[i].weight;
      if (threshold <= 0) {
        return weightedPool[i].candidate.move;
      }
    }
    return weightedPool[weightedPool.length - 1].candidate.move;
  }

  const cappedCandidates = topBandMoves.slice(0, Math.min(topBandMoves.length, tuning.hardCandidateCap));
  const index = Math.floor(random() * cappedCandidates.length);
  return cappedCandidates[index].move;
};

/** What the caller already knows about the game, to save replaying it. */
export type KnownGameContext = {
  /** game.history().length. */
  plyCount?: number;
  /** hasStandardOpeningProvenance(game). */
  standardOpeningProvenance?: boolean;
};

/**
 * The steps before a search: a finished game (null), Easy, and the opening
 * books. SAN of the move, or undefined when the position has to be searched.
 */
export const getMoveWithoutSearch = (
  game: Chess,
  difficulty: string,
  tuning: AiTuning,
  known: KnownGameContext = {},
): string | null | undefined => {
  if (game.isGameOver()) return null;
  if (difficulty === 'easy') return pickEasyMove(game);

  const usesBook = (difficulty === 'hard' || difficulty === 'medium') && tuning.openingBookEnabled
    && (known.standardOpeningProvenance ?? hasStandardOpeningProvenance(game));
  if (!usesBook) {
    // Do not keep a stale committed line around if opening variety is disabled
    // or later re-enabled mid-game.
    if (difficulty === 'hard') resetOpeningState();
    return undefined;
  }

  const plyCount = known.plyCount ?? game.history().length;
  if (difficulty === 'hard') {
    const color = game.turn();
    // Reset and pick a new committed opening line at the start of each game.
    const aiMovesMade = color === 'w' ? Math.floor(plyCount / 2) : Math.floor((plyCount - 1) / 2);
    if (aiMovesMade === 0) selectCommittedLine(color);
    // Follow the committed line if no threat detected
    const committedMove = getCommittedOpeningMove(game, color, plyCount);
    if (committedMove) return committedMove;
  }
  // From openingBookMaxPly on the book answers null: skip its replay of the game.
  return (plyCount < tuning.openingBookMaxPly ? getOpeningBookMove(game, tuning) : null) ?? undefined;
};

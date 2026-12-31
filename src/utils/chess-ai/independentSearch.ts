/**
 * A reproducible search for tests and research scripts: any depth cap, tie
 * order and feature set, without the opening books or the worker's reused
 * table. The production worker never imports this module.
 */
import { runKernelSearch, backtrackPenalty, type KernelFeatures } from './independent/kernelSearch';
import { kernelPositionFromInput, previousOwnMoveFromHistory, type KernelStageHooks } from './independent/kernelEngine';
import { MAX_MOVES, moveCodeToSan, moveCodeToUci } from './independent/moveCode';
import type { EngineAdapterComputeInput } from '../../workers/engineAdapter';
import { createGameFromInput } from '../../workers/tsEngineAdapter';
import { TS_MIN_DEPTH_GRACE_MS } from '../aiWorkerPolicy';
import { pickMoveFromTopBand, resolveAiTuning, resolveSearchBudgetMs, resolveSearchDeadlinesMs } from '../chessAI';
import { commitSearchDiagnostics, getLastSearchDiagnostics, resetSearchCounters, searchState } from './chessAISearchDiagnostics';
import { setSearchCancellationCheck, setSearchDeadline } from './chessAISearchTiming';
import type { SearchPosition } from './searchPosition';

/** The search position of a request, after validating its history and FEN. */
export const createIndependentPosition = (input: EngineAdapterComputeInput): SearchPosition =>
  kernelPositionFromInput(input, createGameFromInput(input));

export type ComparisonOptions = KernelStageHooks & {
  input: EngineAdapterComputeInput;
  /** Cap iterative deepening; omit for a fixed-time search. */
  maxDepth?: number;
  timeLimitMs?: number;
  random?: () => number;
  kernelFeatures?: Readonly<KernelFeatures>;
};

/** Root moves are tried in UCI order and the state is fresh, so runs to a fixed depth are reproducible. */
export const searchForComparison = (options: ComparisonOptions) => {
  const { input } = options;
  if (!['medium', 'hard', 'expert'].includes(input.difficulty)) throw new Error('comparison supports medium, hard and expert only');
  const root = createGameFromInput(input);
  const position = kernelPositionFromInput(input, root);
  const checkpoint = position.checkpoint();
  const tuning = Object.freeze({ ...resolveAiTuning({ ...input.tuning, openingBookEnabled: false }) });
  const color = position.turn;
  const random = options.random ?? (() => 0);
  const maxDepth = Math.min(20, Math.max(1, Math.floor(options.maxDepth ?? 20)));
  let completedDepth = 0; let partialDepth = 0;
  let selected: number | undefined;
  let selectedScore: number | null = null;
  resetSearchCounters(); searchState.searchAborted = false;
  setSearchCancellationCheck(options.shouldAbort);
  try {
    options.onPosition?.(position);
    const isDrawn = position.repetitionCount >= 3 || position.isInsufficientMaterial() || position.drawHalfmoveClock >= 100;
    if (!isDrawn && position.hasLegalMove()) {
      const buffer = new Int32Array(MAX_MOVES);
      const rootOrder = Array.from(buffer.subarray(0, position.generateMoveCodes(buffer)))
        .map((move) => ({ move, uci: moveCodeToUci(move) }))
        .sort((a, b) => a.uci.localeCompare(b.uci)).map(({ move }) => move);
      const previousOwnMove = previousOwnMoveFromHistory(position, input.history);
      const openingPhase = root.history().length < 8;
      const { softMs, hardMs } = resolveSearchDeadlinesMs(input.difficulty, options.timeLimitMs ?? input.timeLimitMs);
      const start = performance.now();
      const hardDeadline = start + resolveSearchBudgetMs(hardMs);
      const result = runKernelSearch(position, rootOrder, { color, tuning, difficulty: input.difficulty, maxDepth,
        openingPhase, previousOwnMove, softDeadline: start + resolveSearchBudgetMs(softMs), hardDeadline,
        firstDepthDeadline: Math.max(hardDeadline, start + TS_MIN_DEPTH_GRACE_MS), features: options.kernelFeatures });
      ({ completedDepth, partialDepth } = result);
      const scored = result.rootMoves.map(({ move, rawScore }) => ({
        move, score: rawScore - backtrackPenalty(move, previousOwnMove, tuning)
          + (input.difficulty === 'medium' ? random() * tuning.mediumNoise : 0),
      }));
      selected = pickMoveFromTopBand(scored, input.difficulty, openingPhase, tuning, random);
      selectedScore = scored.find((entry) => entry.move === selected)?.score ?? null;
    }
    commitSearchDiagnostics(completedDepth, partialDepth);
    const diagnostics = getLastSearchDiagnostics();
    return { move: selected === undefined ? null : moveCodeToSan(root, selected),
      uci: selected === undefined ? null : moveCodeToUci(selected), score: selectedScore, completedDepth, partialDepth, diagnostics,
      repetitionStatus: position.repetitionStatus };
  } finally {
    position.restore(checkpoint);
    setSearchCancellationCheck(); setSearchDeadline(Infinity);
    searchState.searchAborted = false;
  }
};

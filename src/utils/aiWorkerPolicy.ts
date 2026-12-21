export type AiWorkerBackend = 'ts' | 'stockfish-wasm';

export interface StockfishLevel {
  /** Think time per move when the player has not changed it. */
  defaultMoveTimeMs: number;
  /** Longest think time the player may request. */
  maxMoveTimeMs: number;
  /** False pins Stockfish's skill level at 20 (full strength); only think time changes. */
  skillAdjustable: boolean;
}

/**
 * The difficulties played by Stockfish, weakest first. They share one engine
 * at full strength, so a longer think time is what makes each level stronger.
 * Add a level here and in the lobby, saved games, worker validation and
 * translations; no other code compares against a single difficulty.
 */
export const STOCKFISH_LEVELS: Readonly<Record<string, StockfishLevel>> = {
  expert: { defaultMoveTimeMs: 3_200, maxMoveTimeMs: 20_000, skillAdjustable: true },
  grandmaster: { defaultMoveTimeMs: 8_000, maxMoveTimeMs: 30_000, skillAdjustable: false },
  wcd: { defaultMoveTimeMs: 15_000, maxMoveTimeMs: 60_000, skillAdjustable: false },
};

// Own-property lookup: 'constructor' and '__proto__' are not difficulties.
const getStockfishLevel = (difficulty: string): StockfishLevel | undefined =>
  Object.prototype.hasOwnProperty.call(STOCKFISH_LEVELS, difficulty) ? STOCKFISH_LEVELS[difficulty] : undefined;

export const isStockfishDifficulty = (difficulty: string): boolean => getStockfishLevel(difficulty) !== undefined;
export const isStockfishSkillAdjustable = (difficulty: string): boolean =>
  getStockfishLevel(difficulty)?.skillAdjustable !== false;
// Other difficulties (Stockfish fallbacks, unknown names) get the Expert budget.
export const resolveStockfishMaxMoveTimeMs = (difficulty: string): number =>
  (getStockfishLevel(difficulty) ?? STOCKFISH_LEVELS.expert).maxMoveTimeMs;
export const resolveStockfishDefaultMoveTimeMs = (difficulty: string): number =>
  (getStockfishLevel(difficulty) ?? STOCKFISH_LEVELS.expert).defaultMoveTimeMs;

/** localStorage key of a difficulty's think-time setting; Expert keeps the original key. */
export const resolveStockfishMoveTimeStorageKey = (difficulty: string): string =>
  difficulty === 'expert' || !isStockfishDifficulty(difficulty)
    ? 'single-player-stockfish-movetime'
    : `single-player-stockfish-movetime-${difficulty}`;

export function resolveAiWorkerCount(
  backend: AiWorkerBackend,
  difficulty: string,
  canShare: boolean,
  hardwareConcurrency = 2,
): number {
  if (backend === 'stockfish-wasm' || !canShare || difficulty !== 'hard') {
    return 1;
  }

  const availableCores = Number.isFinite(hardwareConcurrency)
    ? Math.max(1, Math.floor(hardwareConcurrency))
    : 2;
  return Math.min(availableCores, 2);
}

/** Preserve the existing response allowance for the TypeScript engine. */
export const AI_WORKER_RESPONSE_GRACE_MS = 8_000;

/** Shared limits: keep the watchdog in sync with the engines' actual deadlines. */
export const STOCKFISH_INIT_TIMEOUT_MS = 1_500;
export const STOCKFISH_SEARCH_TIMEOUT_BUFFER_MS = 1_200;
export const TS_MIN_DEPTH_GRACE_MS = 2_000;

// Cold boot: factory, assets, module, UCI ack, initial ready, per-move ready.
// Each stage can wait for the full Stockfish initialization timeout.
const STOCKFISH_COLD_START_WAIT_COUNT = 6;
const WATCHDOG_SCHEDULING_MARGIN_MS = 1_000;

/** Include full Stockfish startup/search recovery plus the TS depth-one fallback. */
export const STOCKFISH_WORKER_RESPONSE_GRACE_MS =
  STOCKFISH_COLD_START_WAIT_COUNT * STOCKFISH_INIT_TIMEOUT_MS
  + STOCKFISH_SEARCH_TIMEOUT_BUFFER_MS
  + TS_MIN_DEPTH_GRACE_MS
  + WATCHDOG_SCHEDULING_MARGIN_MS;

/** Default TS engine think time per difficulty; deeper search = stronger play. */
export const TS_SEARCH_TIME_MS: Readonly<Record<string, number>> = {
  easy: 250,
  medium: 3_000,
  hard: 10_000,
  expert: 3_000,
  grandmaster: STOCKFISH_LEVELS.grandmaster.defaultMoveTimeMs,
  wcd: STOCKFISH_LEVELS.wcd.defaultMoveTimeMs,
};

/**
 * With a default (difficulty) budget, the TS engine stops starting new depths
 * once the budget is spent but may keep searching the depth in progress up to
 * this multiple of the budget, so the extra time is not thrown away.
 */
export const TS_DEPTH_COMPLETION_FACTOR = 3;

/** How long the engine is expected to think for one move (before any overrun). */
export function resolveAiSearchTimeMs(
  backend: AiWorkerBackend,
  difficulty: string,
  stockfishMoveTimeMs?: number,
): number {
  if (backend !== 'stockfish-wasm') return TS_SEARCH_TIME_MS[difficulty] ?? 1_000;
  return typeof stockfishMoveTimeMs === 'number'
    && Number.isFinite(stockfishMoveTimeMs)
    && stockfishMoveTimeMs > 0
    ? Math.min(resolveStockfishMaxMoveTimeMs(difficulty), Math.max(200, Math.floor(stockfishMoveTimeMs)))
    : resolveStockfishDefaultMoveTimeMs(difficulty);
}

export function resolveAiWorkerResponseTimeoutMs(
  backend: AiWorkerBackend,
  difficulty: string,
  stockfishMoveTimeMs?: number,
): number {
  const searchTimeMs = backend === 'stockfish-wasm'
    ? resolveAiSearchTimeMs(backend, difficulty, stockfishMoveTimeMs)
    : resolveAiSearchTimeMs(backend, difficulty) * TS_DEPTH_COMPLETION_FACTOR;
  const graceMs = backend === 'stockfish-wasm'
    ? STOCKFISH_WORKER_RESPONSE_GRACE_MS
    : AI_WORKER_RESPONSE_GRACE_MS;
  return searchTimeMs + graceMs;
}

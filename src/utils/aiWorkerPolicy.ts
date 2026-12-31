export type AiWorkerBackend = 'ts' | 'stockfish-wasm';

interface StockfishLevel {
  readonly skill: number;
  readonly defaultMoveTimeMs: number;
  readonly customMaxMs?: number;
}

// Only Custom accepts player overrides. Skill is Stockfish's internal scale, not Elo.
export const STOCKFISH_LEVELS: Readonly<Record<string, StockfishLevel>> = {
  expert: { skill: 15, defaultMoveTimeMs: 3_200 },
  grandmaster: { skill: 18, defaultMoveTimeMs: 8_000 },
  wcd: { skill: 20, defaultMoveTimeMs: 15_000 },
  custom: { skill: 20, defaultMoveTimeMs: 3_200, customMaxMs: 60_000 },
  // The level test: strength comes from the opponent's Elo and a fixed amount of
  // search, not from the skill. The time is only a limit for slow devices.
  rated: { skill: 0, defaultMoveTimeMs: 5_000 },
};

/** Level-test opponents answer no faster, so that quick moves give nothing away. */
export const RATED_REPLY_MIN_MS = 1_000;

// Own-property lookup: 'constructor' and '__proto__' are not difficulties.
const getStockfishLevel = (difficulty: string): StockfishLevel | undefined =>
  Object.prototype.hasOwnProperty.call(STOCKFISH_LEVELS, difficulty) ? STOCKFISH_LEVELS[difficulty] : undefined;

export const isStockfishDifficulty = (difficulty: string): boolean => getStockfishLevel(difficulty) !== undefined;
export const isStockfishSkillAdjustable = (difficulty: string): boolean =>
  getStockfishLevel(difficulty)?.customMaxMs !== undefined;

export function resolveStockfishSkill(difficulty: string, override?: number): number {
  const level = getStockfishLevel(difficulty) ?? STOCKFISH_LEVELS.expert;
  if (level.customMaxMs && typeof override === 'number' && Number.isFinite(override)) {
    return Math.min(20, Math.max(0, Math.round(override)));
  }
  return level.skill;
}

export const resolveStockfishDefaultMoveTimeMs = (difficulty: string): number =>
  (getStockfishLevel(difficulty) ?? STOCKFISH_LEVELS.expert).defaultMoveTimeMs;

export const resolveStockfishMaxMoveTimeMs = (difficulty: string): number =>
  getStockfishLevel(difficulty)?.customMaxMs ?? resolveStockfishDefaultMoveTimeMs(difficulty);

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
/** The engine is 1.7 MB: enough time for a connection of 2 Mbit/s. */
export const STOCKFISH_LOAD_TIMEOUT_MS = 8_000;
export const STOCKFISH_SEARCH_TIMEOUT_BUFFER_MS = 1_200;
export const TS_MIN_DEPTH_GRACE_MS = 2_000;

// Cold boot: the download and the first UCI answer, which waits for the
// compilation, then the initial ready and the per-move ready.
const STOCKFISH_COLD_START_MS = 2 * STOCKFISH_LOAD_TIMEOUT_MS + 2 * STOCKFISH_INIT_TIMEOUT_MS;
const WATCHDOG_SCHEDULING_MARGIN_MS = 1_000;

/** Include full Stockfish startup/search recovery plus the TS depth-one fallback. */
export const STOCKFISH_WORKER_RESPONSE_GRACE_MS =
  STOCKFISH_COLD_START_MS
  + STOCKFISH_SEARCH_TIMEOUT_BUFFER_MS
  + TS_MIN_DEPTH_GRACE_MS
  + WATCHDOG_SCHEDULING_MARGIN_MS;

/** Default TS engine think time per difficulty; deeper search = stronger play. */
export const TS_SEARCH_TIME_MS: Readonly<Record<string, number>> = {
  easy: 250,
  medium: 3_000,
  hard: 10_000,
  expert: 3_000,
  custom: STOCKFISH_LEVELS.custom.defaultMoveTimeMs,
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
  if (!isStockfishSkillAdjustable(difficulty)) return resolveStockfishDefaultMoveTimeMs(difficulty);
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

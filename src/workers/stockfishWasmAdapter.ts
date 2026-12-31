import { Chess } from 'chess.js';
import {
  STOCKFISH_INIT_TIMEOUT_MS,
  STOCKFISH_LOAD_TIMEOUT_MS,
  STOCKFISH_SEARCH_TIMEOUT_BUFFER_MS,
  isStockfishDifficulty,
  resolveStockfishSkill,
  resolveAiSearchTimeMs,
  resolveStockfishDefaultMoveTimeMs,
} from '../utils/aiWorkerPolicy';
import { STOCKFISH_ELO_NODES } from '../utils/ratedOpponents';
import type { EngineAdapter, EngineAdapterComputeInput, EngineAdapterInitInput } from './engineAdapter';
import { startStockfishWorker } from './stockfishWorker';

interface StockfishEngine {
  postMessage: (command: string) => void;
  terminate: () => void;
}

/** Starts an engine that reports each line it prints, or the error that stopped it. */
export type StockfishEngineStarter = (
  onLine: (line: string) => void,
  onError: (error: Error) => void,
) => Promise<StockfishEngine>;

type Waiter = {
  id: number;
  predicate: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
};

type StockfishWasmAdapterOptions = {
  initTimeoutMs?: number;
  loadTimeoutMs?: number;
  searchTimeoutBufferMs?: number;
  createEngine?: StockfishEngineStarter;
  resolveThreads?: () => number;
  resolveHashMb?: () => number;
};

const UCI_MOVE_PATTERN = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  onLateResolve?: (value: T) => void,
): Promise<T> => {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      reject(new Error(timeoutMessage));
    }, timeoutMs);
  });
  const trackedPromise = promise.then((value) => {
    if (timedOut) {
      try {
        onLateResolve?.(value);
      } catch {
        // Cleanup hooks must not turn a settled timeout into an unhandled error.
      }
    }
    return value;
  });
  try {
    return await Promise.race([trackedPromise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
};

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const resolveEffectiveSkillLevel = (difficulty: string, override?: number): number => {
  if (difficulty === 'easy') return 3;
  if (difficulty === 'medium') return 8;
  if (difficulty === 'hard') return 15;
  return resolveStockfishSkill(difficulty, override);
};

const resolveDefaultMoveTimeMs = (difficulty: string): number => {
  if (difficulty === 'easy') return 250;
  if (difficulty === 'medium') return 600;
  if (difficulty === 'hard') return 1600;
  return resolveStockfishDefaultMoveTimeMs(difficulty); // expert, wcd and unknown
};

const normalizeBestMoveToSan = (fen: string, uciMove: string): string | null => {
  const match = UCI_MOVE_PATTERN.exec(uciMove);
  if (!match) return null;

  try {
    const game = fen === 'start' ? new Chess() : new Chess(fen);
    const move = game.move({
      from: match[1],
      to: match[2],
      promotion: match[3],
    });
    return move?.san ?? null;
  } catch {
    return null;
  }
};

type NormalizedStockfishPosition = {
  fen: string;
  command: string;
};

const normalizeStockfishPosition = (input: EngineAdapterComputeInput): NormalizedStockfishPosition => {
  if (
    typeof input.fen !== 'string'
    || CONTROL_CHARACTER_PATTERN.test(input.fen)
    || (input.historyStartFen !== undefined && CONTROL_CHARACTER_PATTERN.test(input.historyStartFen))
  ) {
    throw new Error('invalid AI position');
  }

  const expectedGame = new Chess();
  if (input.fen !== 'start') {
    try {
      expectedGame.load(input.fen);
    } catch {
      throw new Error('invalid AI position');
    }
  }

  if (input.historyStartFen !== undefined && input.history === undefined) {
    throw new Error('invalid AI move history');
  }
  let game: Chess;
  if (input.historyStartFen !== undefined) {
    try {
      game = new Chess(input.historyStartFen);
    } catch {
      throw new Error('invalid AI move history');
    }
  } else {
    game = new Chess();
  }
  if (input.history !== undefined) {
    if (!Array.isArray(input.history)) {
      throw new Error('invalid AI move history');
    }
    for (const uci of input.history) {
      if (typeof uci !== 'string') {
        throw new Error('invalid AI move history');
      }
      const match = UCI_MOVE_PATTERN.exec(uci);
      if (!match) {
        throw new Error('invalid AI move history');
      }
      let move;
      try {
        move = game.move({
          from: match[1],
          to: match[2],
          promotion: match[3],
        });
      } catch {
        throw new Error('invalid AI move history');
      }
      if (!move) {
        throw new Error('invalid AI move history');
      }
    }
    if (game.fen() !== expectedGame.fen()) {
      throw new Error('AI move history does not match FEN');
    }
  } else if (input.fen !== 'start') {
    game.load(expectedGame.fen());
  }

  const fen = game.fen();
  const command = input.history !== undefined
    ? input.historyStartFen !== undefined
      ? input.history.length === 0
        ? `position fen ${input.historyStartFen}`
        : `position fen ${input.historyStartFen} moves ${input.history.join(' ')}`
      : input.history.length === 0
        ? 'position startpos'
        : `position startpos moves ${input.history.join(' ')}`
    : input.fen === 'start'
      ? 'position startpos'
      : `position fen ${fen}`;
  return { fen, command };
};

const defaultResolveThreads = (): number => {
  const concurrency = typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
    ? navigator.hardwareConcurrency
    : 1;
  return clamp(Math.floor(concurrency || 1), 1, 4);
};

const defaultResolveHashMb = (): number => 32;

export class StockfishWasmAdapter implements EngineAdapter {
  private readonly initTimeoutMs: number;

  private readonly loadTimeoutMs: number;

  private readonly searchTimeoutBufferMs: number;

  private readonly createEngine: StockfishEngineStarter;

  private readonly resolveThreads: () => number;

  private readonly resolveHashMb: () => number;

  private engine: StockfishEngine | null = null;

  private engineReadyPromise: Promise<void> | null = null;

  private engineGeneration = 0;

  private commandChain: Promise<void> = Promise.resolve();

  private waiters = new Map<number, Waiter>();

  private waiterId = 0;

  private currentStrength: string | null = null;

  private readonly handleEngineLine = (generation: number, line: string): void => {
    if (generation !== this.engineGeneration) return;
    const normalized = line.trim();
    for (const [id, waiter] of this.waiters.entries()) {
      if (!waiter.predicate(normalized)) {
        continue;
      }
      this.waiters.delete(id);
      clearTimeout(waiter.timeoutId);
      waiter.resolve(normalized);
      break;
    }
  };

  constructor(options: StockfishWasmAdapterOptions = {}) {
    this.initTimeoutMs = options.initTimeoutMs ?? STOCKFISH_INIT_TIMEOUT_MS;
    this.loadTimeoutMs = options.loadTimeoutMs ?? STOCKFISH_LOAD_TIMEOUT_MS;
    this.searchTimeoutBufferMs = options.searchTimeoutBufferMs ?? STOCKFISH_SEARCH_TIMEOUT_BUFFER_MS;
    this.createEngine = options.createEngine ?? startStockfishWorker;
    this.resolveThreads = options.resolveThreads ?? defaultResolveThreads;
    this.resolveHashMb = options.resolveHashMb ?? defaultResolveHashMb;
  }

  async init(_input?: EngineAdapterInitInput): Promise<void> {
    await this.withCommandLock(async () => {
      await this.ensureReady();
    });
  }

  async computeBestMove(input: EngineAdapterComputeInput): Promise<string | null> {
    const position = normalizeStockfishPosition(input);
    return this.withCommandLock(async () => {
      try {
        await this.ensureReady();
        this.applyStrength(input);
        await this.sendAndWait('isready', (line) => line === 'readyok', this.initTimeoutMs);

        // No per-move `ucinewgame`: it wipes the hash table, throwing away the
        // previous move's search. Entries are keyed by position, so reusing
        // them across moves (or games) is safe.
        this.send(position.command);

        const moveTimeMs = isStockfishDifficulty(input.difficulty)
          ? resolveAiSearchTimeMs('stockfish-wasm', input.difficulty, input.timeLimitMs)
          : clamp(Math.floor(input.timeLimitMs || resolveDefaultMoveTimeMs(input.difficulty)), 50, 20_000);
        const bestMoveLine = await this.sendAndWait(
          input.stockfishElo === undefined
            ? `go movetime ${moveTimeMs}`
            : `go nodes ${STOCKFISH_ELO_NODES} movetime ${moveTimeMs}`,
          (line) => line.startsWith('bestmove '),
          moveTimeMs + this.searchTimeoutBufferMs,
        );

        const bestMove = bestMoveLine.split(/\s+/)[1];
        if (!bestMove || bestMove === '(none)') {
          return null;
        }
        return normalizeBestMoveToSan(position.fen, bestMove);
      } catch (error) {
        this.dispose();
        throw error;
      }
    });
  }

  dispose(reason = new Error('stockfish-wasm-disposed')): void {
    this.engineGeneration += 1;
    this.rejectAllWaiters(reason);
    this.engine?.terminate();
    this.engine = null;
    this.engineReadyPromise = null;
    this.currentStrength = null;
  }

  private async withCommandLock<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.commandChain.then(operation, operation);
    this.commandChain = run.then(() => undefined, () => undefined);
    return run;
  }

  private async ensureReady(): Promise<void> {
    if (!this.engineReadyPromise) {
      this.engineReadyPromise = this.bootstrapEngine();
    }
    await this.engineReadyPromise;
  }

  private async bootstrapEngine(): Promise<void> {
    const generation = this.engineGeneration + 1;
    this.engineGeneration = generation;
    try {
      const engine = await withTimeout(
        this.createEngine(
          (line) => this.handleEngineLine(generation, line),
          (error) => { if (generation === this.engineGeneration) this.dispose(error); },
        ),
        this.loadTimeoutMs,
        `stockfish-wasm-engine-timeout-${this.loadTimeoutMs}ms`,
        (lateEngine) => lateEngine.terminate(),
      );
      if (generation !== this.engineGeneration) {
        engine.terminate();
        throw new Error('stockfish-wasm-engine-stale');
      }
      this.engine = engine;

      // The first answer comes once the engine is compiled.
      await this.sendAndWait('uci', (line) => line === 'uciok', this.loadTimeoutMs);
      this.send(`setoption name Threads value ${this.resolveThreads()}`);
      this.send(`setoption name Hash value ${this.resolveHashMb()}`);
      this.send('ucinewgame');
      await this.sendAndWait('isready', (line) => line === 'readyok', this.initTimeoutMs);
    } catch (error) {
      if (generation === this.engineGeneration) {
        this.dispose();
      }
      throw error;
    }
  }

  private applyStrength({ difficulty, stockfishSkillLevel, stockfishElo }: EngineAdapterComputeInput): void {
    // Drive the levels through `Skill Level` alone (20 = full strength). With
    // UCI_LimitStrength on, Stockfish ignores Skill Level and derives it from
    // UCI_Elo. It silently rejects values outside its range and then plays at
    // the lowest one.
    // Only the opponents of the level test are set by Elo. They use one thread
    // because their strength must not depend on the device.
    const options = stockfishElo === undefined
      ? [`Threads value ${this.resolveThreads()}`, 'UCI_LimitStrength value false', `Skill Level value ${resolveEffectiveSkillLevel(difficulty, stockfishSkillLevel)}`]
      : ['Threads value 1', 'UCI_LimitStrength value true', `UCI_Elo value ${stockfishElo}`];
    const strength = options.join();
    if (this.currentStrength === strength) return;
    options.forEach((option) => this.send(`setoption name ${option}`));
    this.currentStrength = strength;
  }

  private send(command: string): void {
    if (!this.engine) {
      throw new Error('stockfish-wasm-engine-not-ready');
    }
    this.engine.postMessage(command);
  }

  private async sendAndWait(
    command: string,
    predicate: (line: string) => boolean,
    timeoutMs: number,
  ): Promise<string> {
    const id = this.waiterId++;
    const waitPromise = new Promise<string>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.waiters.delete(id);
        const timeoutError = new Error(`stockfish-wasm-timeout:${command}`);
        // A timed-out search can still emit its old bestmove. Dispose the
        // engine before the next command so that stale output cannot satisfy a
        // later request's waiter.
        this.dispose();
        reject(timeoutError);
      }, timeoutMs);
      this.waiters.set(id, {
        id,
        predicate,
        resolve,
        reject,
        timeoutId,
      });
    });

    try {
      this.send(command);
    } catch (error) {
      const waiter = this.waiters.get(id);
      this.waiters.delete(id);
      if (waiter) clearTimeout(waiter.timeoutId);
      this.dispose();
      throw error;
    }
    return waitPromise;
  }

  private rejectAllWaiters(error: Error): void {
    for (const [id, waiter] of this.waiters.entries()) {
      this.waiters.delete(id);
      clearTimeout(waiter.timeoutId);
      waiter.reject(error);
    }
  }
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import { StockfishWasmAdapter, type StockfishEngineStarter } from '../../src/workers/stockfishWasmAdapter';

class FakeStockfishEngine {
  public readonly commands: string[] = [];

  public bestMoveDelayMs = 0;

  public terminateCalls = 0;

  public bestMoveUci = 'e2e4';

  public throwOnCommand: string | null = null;

  /** Reports a crash of the engine's worker. */
  public fail: (error: Error) => void = () => {};

  private onLine: (line: string) => void = () => {};

  readonly start: StockfishEngineStarter = async (onLine, onError) => {
    this.onLine = onLine;
    this.fail = onError;
    return this;
  };

  postMessage(command: string): void {
    if (command === this.throwOnCommand) {
      throw new Error(`post failed: ${command}`);
    }
    this.commands.push(command);
    if (command === 'uci') {
      this.emitAsync('uciok');
      return;
    }
    if (command === 'isready') {
      this.emitAsync('readyok');
      return;
    }
    if (command.startsWith('go movetime ')) {
      this.emitAsync(`bestmove ${this.bestMoveUci} ponder e7e5`, this.bestMoveDelayMs);
    }
  }

  terminate(): void {
    this.terminateCalls += 1;
  }

  private emitAsync(line: string, delayMs = 0): void {
    setTimeout(() => this.onLine(line), delayMs);
  }
}

test('bootstraps UCI and applies base options before the first move', async () => {
  const engine = new FakeStockfishEngine();
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 200,
    resolveThreads: () => 2,
    resolveHashMb: () => 48,
  });

  await adapter.computeBestMove({ fen: 'start', difficulty: 'expert' });

  assert.deepEqual(engine.commands.slice(0, 5), [
    'uci',
    'setoption name Threads value 2',
    'setoption name Hash value 48',
    'ucinewgame',
    'isready',
  ]);
  adapter.dispose();
});

test('a crashed engine fails the request at once and the next one starts a new engine', async () => {
  // Without shared memory the worker only reports an error. Waiting for the
  // timeout would keep the player waiting.
  const broken = new FakeStockfishEngine();
  broken.postMessage = () => { setTimeout(() => broken.fail(new Error('no shared memory')), 0); };
  const working = new FakeStockfishEngine();
  const engines = [broken, working];
  const adapter = new StockfishWasmAdapter({
    createEngine: (onLine, onError) => engines.shift()!.start(onLine, onError),
    initTimeoutMs: 60_000,
    loadTimeoutMs: 60_000,
  });

  await assert.rejects(adapter.computeBestMove({ fen: 'start', difficulty: 'expert' }) as Promise<unknown>, /no shared memory/);
  assert.equal(broken.terminateCalls, 1);
  assert.equal(await adapter.computeBestMove({ fen: 'start', difficulty: 'expert' }), 'e4');

  broken.fail(new Error('late error of the old engine'));
  assert.equal(working.terminateCalls, 0);
  adapter.dispose();
});

test('downloading and compiling the engine get more time than its other answers', async () => {
  const engine = new FakeStockfishEngine();
  const answer = engine.postMessage.bind(engine);
  engine.postMessage = (command) => { setTimeout(() => answer(command), command === 'uci' ? 60 : 0); };
  const adapter = new StockfishWasmAdapter({
    createEngine: async (onLine, onError) => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return engine.start(onLine, onError);
    },
    initTimeoutMs: 30,
    loadTimeoutMs: 500,
  });

  assert.equal(await adapter.computeBestMove({ fen: 'start', difficulty: 'expert' }), 'e4');
  assert.equal(engine.terminateCalls, 0);
  adapter.dispose();
});

test('Expert keeps skill 15', async () => {
  // Stockfish ignores a UCI_Elo outside its range. Mapping skill 20 to
  // UCI_Elo 3200 under UCI_LimitStrength once left it at its weakest.
  const engine = new FakeStockfishEngine();
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 200,
  });

  await adapter.computeBestMove({ fen: 'start', difficulty: 'expert', timeLimitMs: 100 });

  assert.ok(engine.commands.includes('setoption name UCI_LimitStrength value false'));
  assert.ok(engine.commands.includes('setoption name Skill Level value 15'));
  assert.ok(!engine.commands.includes('setoption name UCI_LimitStrength value true'));
  assert.ok(!engine.commands.some((command) => command.startsWith('setoption name UCI_Elo')));
  adapter.dispose();
});

test('wcd mode plays at full strength and thinks longer by default', async () => {
  const engine = new FakeStockfishEngine();
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 200,
  });

  await adapter.computeBestMove({ fen: 'start', difficulty: 'wcd', stockfishSkillLevel: 3 });

  assert.ok(engine.commands.includes('setoption name Skill Level value 20'), 'WCD ignores the skill override');
  assert.ok(!engine.commands.includes('setoption name Skill Level value 3'));
  assert.ok(engine.commands.includes('go movetime 15000'));
  adapter.dispose();
});

test('WCD and Expert ignore time overrides', async () => {
  const engine = new FakeStockfishEngine();
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 200,
  });
  await adapter.computeBestMove({ fen: 'start', difficulty: 'wcd', timeLimitMs: 90_000 });
  assert.ok(engine.commands.includes('go movetime 15000'));
  await adapter.computeBestMove({ fen: 'start', difficulty: 'expert', timeLimitMs: 90_000 });
  assert.ok(engine.commands.includes('go movetime 3200'));
  adapter.dispose();
});

test('keeps the engine hash between moves instead of resetting every search', async () => {
  const engine = new FakeStockfishEngine();
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 200,
  });

  await adapter.computeBestMove({ fen: 'start', difficulty: 'expert', timeLimitMs: 50 });
  engine.bestMoveUci = 'g1f3';
  await adapter.computeBestMove({
    fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
    history: ['e2e4', 'e7e5'],
    difficulty: 'expert',
    timeLimitMs: 50,
  });

  assert.equal(engine.commands.filter((command) => command === 'ucinewgame').length, 1);
  adapter.dispose();
});

test('computes best move with difficulty mapping and movetime', async () => {
  const engine = new FakeStockfishEngine();
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 200,
  });

  const bestMove = await adapter.computeBestMove({
    fen: 'start',
    difficulty: 'hard',
    timeLimitMs: 777,
  });

  assert.equal(bestMove, 'e4');
  assert.ok(engine.commands.includes('setoption name Skill Level value 15'));
  assert.ok(engine.commands.includes('position startpos'));
  assert.ok(engine.commands.includes('go movetime 777'));
  adapter.dispose();
});

test('respects explicit stockfish skill override', async () => {
  const engine = new FakeStockfishEngine();
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 200,
  });

  const bestMove = await adapter.computeBestMove({
    fen: 'start',
    difficulty: 'custom',
    stockfishSkillLevel: 7,
    timeLimitMs: 500,
  });

  assert.equal(bestMove, 'e4');
  assert.ok(engine.commands.includes('setoption name UCI_LimitStrength value false'));
  assert.ok(engine.commands.includes('setoption name Skill Level value 7'));
  assert.ok(!engine.commands.some((command) => command.startsWith('setoption name UCI_Elo')));
  adapter.dispose();
});

test('throws timeout when engine does not return bestmove', async () => {
  const engine = new FakeStockfishEngine();
  const originalPostMessage = engine.postMessage.bind(engine);
  engine.postMessage = (command: string) => {
    if (command.startsWith('go movetime ')) {
      engine.commands.push(command);
      return;
    }
    originalPostMessage(command);
  };

  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 100,
    searchTimeoutBufferMs: 20,
  });

  await assert.rejects(
    adapter.computeBestMove({
      fen: 'start',
      difficulty: 'easy',
      timeLimitMs: 60,
    }),
    /stockfish-wasm-timeout:go movetime 60/,
  );
  assert.equal(engine.terminateCalls, 1);
  adapter.dispose();
});

test('recreates Stockfish after a search timeout before the next request', async () => {
  const slowEngine = new FakeStockfishEngine();
  slowEngine.bestMoveDelayMs = 350;
  const recoveredEngine = new FakeStockfishEngine();
  let starts = 0;
  const adapter = new StockfishWasmAdapter({
    createEngine: (onLine, onError) => {
      starts += 1;
      return (starts === 1 ? slowEngine : recoveredEngine).start(onLine, onError);
    },
    initTimeoutMs: 100,
    searchTimeoutBufferMs: 0,
  });

  await assert.rejects(
    adapter.computeBestMove({
      fen: 'start',
      difficulty: 'custom',
      timeLimitMs: 200,
    }),
    /stockfish-wasm-timeout:go movetime 200/,
  );

  assert.equal(await adapter.computeBestMove({
    fen: 'start',
    difficulty: 'custom',
    timeLimitMs: 200,
  }), 'e4');
  assert.equal(starts, 2);
  assert.equal(slowEngine.terminateCalls, 1);
  adapter.dispose();
});

test('ignores stale output from a disposed engine', async () => {
  const staleEngine = new FakeStockfishEngine();
  staleEngine.bestMoveDelayMs = 70;
  staleEngine.bestMoveUci = 'a2a3';
  const currentEngine = new FakeStockfishEngine();
  currentEngine.bestMoveDelayMs = 30;
  let starts = 0;
  const adapter = new StockfishWasmAdapter({
    createEngine: (onLine, onError) => {
      starts += 1;
      return (starts === 1 ? staleEngine : currentEngine).start(onLine, onError);
    },
    initTimeoutMs: 100,
    searchTimeoutBufferMs: 0,
  });

  await assert.rejects(
    adapter.computeBestMove({ fen: 'start', difficulty: 'hard', timeLimitMs: 50 }),
    /stockfish-wasm-timeout:go movetime 50/,
  );
  assert.equal(
    await adapter.computeBestMove({ fen: 'start', difficulty: 'hard', timeLimitMs: 50 }),
    'e4',
  );
  adapter.dispose();
});

test('rejects invalid or control-character FEN before sending UCI commands', async () => {
  const engine = new FakeStockfishEngine();
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 100,
  });

  await assert.rejects(
    adapter.computeBestMove({ fen: 'not-a-fen', difficulty: 'medium' }),
    /invalid AI position/,
  );
  await assert.rejects(
    adapter.computeBestMove({ fen: 'start\nposition startpos', difficulty: 'medium' }),
    /invalid AI position/,
  );
  assert.deepEqual(engine.commands, []);
  adapter.dispose();
});

test('validates Stockfish history against the requested FEN', async () => {
  const engine = new FakeStockfishEngine();
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 100,
  });
  const afterE4 = new Chess();
  afterE4.move('e4');

  await assert.rejects(
    adapter.computeBestMove({
      fen: afterE4.fen(),
      history: [],
      difficulty: 'medium',
    }),
    /AI move history does not match FEN/,
  );
  assert.deepEqual(engine.commands, []);
  adapter.dispose();
});

test('sends validated history to Stockfish so repetition context is preserved', async () => {
  const engine = new FakeStockfishEngine();
  engine.bestMoveUci = 'e7e5';
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 100,
  });
  const afterE4 = new Chess();
  afterE4.move('e4');

  assert.equal(await adapter.computeBestMove({
    fen: afterE4.fen(),
    history: ['e2e4'],
    difficulty: 'medium',
  }), 'e5');
  assert.ok(engine.commands.includes('position startpos moves e2e4'));
  adapter.dispose();
});

test('replays a bounded history segment from its supplied FEN', async () => {
  const engine = new FakeStockfishEngine();
  engine.bestMoveUci = 'd7d6';
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 100,
  });
  const base = new Chess();
  base.move('e4');
  const game = new Chess(base.fen());
  game.move('Nf6');
  game.move('Nf3');

  assert.equal(await adapter.computeBestMove({
    fen: game.fen(),
    history: ['g8f6', 'g1f3'],
    historyStartFen: base.fen(),
    historyTruncated: true,
    difficulty: 'expert',
    timeLimitMs: 50,
  }), 'd6');
  assert.ok(engine.commands.includes(`position fen ${base.fen()} moves g8f6 g1f3`));
  adapter.dispose();
});

test('terminates an engine that resolves after initialization timeout', async () => {
  const lateEngine = new FakeStockfishEngine();
  const adapter = new StockfishWasmAdapter({
    createEngine: async (onLine, onError) => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return lateEngine.start(onLine, onError);
    },
    loadTimeoutMs: 10,
  });

  await assert.rejects(
    adapter.computeBestMove({ fen: 'start', difficulty: 'medium' }),
    /stockfish-wasm-engine-timeout-10ms/,
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(lateEngine.terminateCalls, 1);
  adapter.dispose();
});

test('disposes Stockfish when a direct UCI command fails', async () => {
  const engine = new FakeStockfishEngine();
  engine.throwOnCommand = 'position startpos';
  const adapter = new StockfishWasmAdapter({
    createEngine: engine.start,
    initTimeoutMs: 100,
  });

  await assert.rejects(
    adapter.computeBestMove({ fen: 'start', difficulty: 'hard', timeLimitMs: 50 }),
    /post failed: position startpos/,
  );
  assert.equal(engine.terminateCalls, 1);
  adapter.dispose();
});

/**
 * End-to-end tests of the kernel in the worker: requests go through the
 * worker runtime and the real TypeScript adapter.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { handleAiComputeRequest, type AiTelemetryMessage, type AiWorkerRuntimeDeps } from '../../src/workers/aiWorkerRuntime';
import type { EngineAdapter, EngineAdapterComputeInput } from '../../src/workers/engineAdapter';
import { TsEngineAdapter } from '../../src/workers/tsEngineAdapter';
import { getLastSearchDiagnostics, resetOpeningState, resolveAiTuning } from '../../src/utils/chessAI';
import { searchState } from '../../src/utils/chess-ai/chessAISearchDiagnostics';
import { createIndependentPosition } from '../../src/utils/chess-ai/independentSearch';
import {
  clearKernelSearchTable, kernelPositionFromInput, kernelTableForTesting, previousOwnMoveFromHistory, searchKernelMove,
} from '../../src/utils/chess-ai/independent/kernelEngine';
import type { SearchPosition } from '../../src/utils/chess-ai/searchPosition';
import { squareFromAlgebraic } from '../../src/utils/chess-ai/searchPosition';

const RUY_LOPEZ = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1', 'f8e7'];
const play = (ucis: readonly string[], start?: string): Chess => {
  const game = start ? new Chess(start) : new Chess();
  for (const u of ucis) game.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  return game;
};
const request = (overrides: Record<string, unknown> = {}) => ({
  type: 'compute-best-move', requestId: 1, fen: play(RUY_LOPEZ).fen(), history: RUY_LOPEZ,
  difficulty: 'hard', backend: 'ts', tuning: { openingBookEnabled: false }, timeLimitMs: 150,
  ...overrides,
});
const runtime = (adapter: EngineAdapter, telemetry: AiTelemetryMessage[] = []): Partial<AiWorkerRuntimeDeps> => ({
  resolveBackend: (backend) => backend ?? 'ts',
  getAdapter: () => adapter,
  emitTelemetry: (event) => { telemetry.push(event); },
});
const withRandom = async <T>(random: () => number, run: () => Promise<T> | T): Promise<T> => {
  const original = Math.random;
  Math.random = random;
  try { return await run(); } finally { Math.random = original; }
};
const seeded = (seed: number) => () => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};

test('the worker answers with a legal kernel move', async () => {
  const positions: SearchPosition[] = [];
  const adapter = new TsEngineAdapter({ onPosition: (p) => positions.push(p) });
  for (const difficulty of ['medium', 'hard', 'expert']) {
    const telemetry: AiTelemetryMessage[] = [];
    const response = await handleAiComputeRequest(request({ difficulty }), runtime(adapter, telemetry));
    assert.equal(response?.error, undefined, difficulty);
    assert.ok(response?.bestMove && play(RUY_LOPEZ).move(response.bestMove), `${difficulty}: ${response?.bestMove}`);
    assert.deepEqual(telemetry, [], difficulty);
    assert.ok(getLastSearchDiagnostics().completedDepth >= 1, difficulty);
  }
  assert.equal(positions.length, 3, 'the kernel searched each request');
});

test('easy and opening-book moves need no search', async () => {
  for (const difficulty of ['easy', 'medium', 'hard']) for (const history of [[], ['e2e4'], ['e2e4', 'e7e5'], ['d2d4', 'g8f6', 'c2c4']]) {
    const positions: SearchPosition[] = [];
    const adapter = new TsEngineAdapter({ onPosition: (p) => positions.push(p) });
    // The committed opening line is worker-global state.
    resetOpeningState();
    const response = await handleAiComputeRequest(request({ difficulty, history, fen: play(history).fen(),
      tuning: { openingBookEnabled: true, openingBookMaxPly: 10 }, timeLimitMs: undefined }), runtime(adapter));
    assert.ok(response?.bestMove && play(history).move(response.bestMove), `${difficulty} ${history}`);
    assert.equal(positions.length, 0, `${difficulty} ${history}`);
  }
});

test('medium and hard selection draws from the real random source', async () => {
  let draws = 0;
  const original = Math.random;
  await withRandom(() => { draws += 1; return original(); }, async () => {
    for (const difficulty of ['medium', 'hard']) {
      const response = await handleAiComputeRequest(request({ difficulty }), runtime(new TsEngineAdapter()));
      assert.ok(response?.bestMove, difficulty);
    }
  });
  assert.ok(draws >= 2, `random draws: ${draws}`);
});

test('a search cancelled midway still returns a legal move and leaves the position at its root', async () => {
  for (const abortAfter of [1, 3, 40, 400]) {
    let checks = 0;
    let position: SearchPosition | undefined;
    let rootFen = '';
    const adapter = new TsEngineAdapter({
      onPosition: (p) => { position = p; rootFen = p.toFen(); },
      shouldAbort: () => (checks += 1) >= abortAfter,
    });
    const response = await handleAiComputeRequest(request({ timeLimitMs: 5_000, difficulty: 'expert' }), runtime(adapter));
    assert.equal(response?.error, undefined);
    assert.ok(response?.bestMove && play(RUY_LOPEZ).move(response.bestMove), `abort after ${abortAfter}: ${response?.bestMove}`);
    assert.ok(checks >= abortAfter, 'the search was cancelled, not finished');
    assert.equal(position?.toFen(), rootFen);
    assert.equal(position?.ply, 0);
    assert.equal(searchState.searchAborted, false, 'no abort flag leaks into the next search');
  }
  // The next search in the same worker is unaffected.
  const next = await handleAiComputeRequest(request(), runtime(new TsEngineAdapter()));
  assert.ok(next?.bestMove);
  assert.ok(getLastSearchDiagnostics().completedDepth >= 1);
});

test('a kernel that throws reports the error, and the worker can answer the next request', async () => {
  let checks = 0;
  let position: SearchPosition | undefined;
  let rootFen = '';
  const telemetry: AiTelemetryMessage[] = [];
  const adapter = new TsEngineAdapter({
    onPosition: (p) => { position = p; rootFen = p.toFen(); },
    shouldAbort: () => { if ((checks += 1) === 20) throw new Error('kernel exploded'); return false; },
  });
  const failed = await handleAiComputeRequest(request({ timeLimitMs: 2_000 }), runtime(adapter, telemetry));
  assert.deepEqual([failed?.bestMove, failed?.error], [null, 'kernel exploded']);
  assert.equal(position?.toFen(), rootFen, 'the kernel restored its position');
  assert.deepEqual(telemetry.map(({ name, level }) => [name, level]), [['backend-compute-failed', 'error']]);

  const next = await handleAiComputeRequest(request({ timeLimitMs: 75 }), runtime(adapter, telemetry));
  assert.equal(next?.error, undefined);
  assert.ok(next?.bestMove && play(RUY_LOPEZ).move(next.bestMove), String(next?.bestMove));
  assert.equal(telemetry.length, 1);
});

test('history errors are reported', async () => {
  const telemetry: AiTelemetryMessage[] = [];
  const response = await handleAiComputeRequest(request({ history: ['e2e5'], fen: 'start' }), runtime(new TsEngineAdapter(), telemetry));
  assert.equal(response?.bestMove, null);
  assert.equal(response?.error, 'invalid AI move history');
  assert.deepEqual(telemetry.map(({ name }) => name), ['backend-compute-failed']);
});

test('the kernel answers when Stockfish fails', async () => {
  const positions: SearchPosition[] = [];
  const telemetry: AiTelemetryMessage[] = [];
  const kernel = new TsEngineAdapter({ onPosition: (p) => positions.push(p) });
  const response = await handleAiComputeRequest(request({ backend: 'stockfish-wasm', difficulty: 'expert' }), {
    resolveBackend: (backend) => backend ?? 'ts',
    getAdapter: (backend) => (backend === 'ts' ? kernel
      : { computeBestMove: () => { throw new Error('stockfish-wasm-timeout'); }, dispose: () => {} }),
    emitTelemetry: (event) => { telemetry.push(event); },
  });
  assert.equal(response?.error, undefined);
  assert.ok(response?.bestMove && play(RUY_LOPEZ).move(response.bestMove), String(response?.bestMove));
  assert.equal(positions.length, 1);
  assert.deepEqual(telemetry.map(({ name }) => name), ['backend-compute-fallback']);
});

test('the worker reuses one kernel transposition table object', async () => {
  const adapter = new TsEngineAdapter();
  await handleAiComputeRequest(request(), runtime(adapter));
  const table = kernelTableForTesting();
  assert.ok(table);
  await handleAiComputeRequest(request({ difficulty: 'expert' }), runtime(adapter));
  await handleAiComputeRequest(request({ fen: play([...RUY_LOPEZ, 'f1e1']).fen(), history: [...RUY_LOPEZ, 'f1e1'] }), runtime(adapter));
  assert.equal(kernelTableForTesting(), table);
});

test('profiling reset clears the kernel table but preserves its allocation', async () => {
  const previousTable = kernelTableForTesting();
  clearKernelSearchTable();
  assert.equal(kernelTableForTesting(), previousTable, 'reset never instantiates a table');

  const adapter = new TsEngineAdapter();
  const response = await handleAiComputeRequest(request({ timeLimitMs: 75 }), runtime(adapter));
  assert.ok(response?.bestMove);
  const table = kernelTableForTesting();
  assert.ok(table && table.occupiedSlotsForTesting() > 0, 'search populated the table');

  clearKernelSearchTable();
  assert.equal(kernelTableForTesting(), table, 'reuse the same table object');
  assert.equal(table.occupiedSlotsForTesting(), 0, 'reset removes all cached entries');

  const next = await handleAiComputeRequest(request({ timeLimitMs: 75 }), runtime(adapter));
  assert.ok(next?.bestMove);
  assert.ok(table.occupiedSlotsForTesting() > 0, 'the next search populates an empty table');
});

test('the kernel stage rebuilds the boundary like the research entry, without chess.js history replays', () => {
  const inputs: EngineAdapterComputeInput[] = [
    { fen: play(RUY_LOPEZ).fen(), history: RUY_LOPEZ, difficulty: 'hard' },
    { fen: 'start', difficulty: 'hard' },
    { fen: '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', difficulty: 'hard' },
    { fen: play(['g1f3', 'g8f6'], new Chess().fen()).fen(), historyStartFen: new Chess().fen(), history: ['g1f3', 'g8f6'], historyTruncated: true, difficulty: 'hard' },
    { fen: play(['g1f3'], '4k3/8/8/8/8/8/8/4K1N1 w - - 0 1').fen(), historyStartFen: '4k3/8/8/8/8/8/8/4K1N1 w - - 0 1', history: ['g1f3'], historyTruncated: false, difficulty: 'hard' },
  ];
  for (const input of inputs) {
    const reference = createIndependentPosition(input);
    const game = input.history ? play(input.history, input.historyStartFen) : new Chess(input.fen === 'start' ? undefined : input.fen);
    const position = kernelPositionFromInput(input, game);
    assert.deepEqual([position.toFen(), position.repetitionStatus, position.hasCompleteHistory, position.repetitionCount],
      [reference.toFen(), reference.repetitionStatus, reference.hasCompleteHistory, reference.repetitionCount], JSON.stringify(input));
  }
  // The previous own move comes from the request, not from chess.js history.
  const random = seeded(9);
  const game = new Chess();
  const history: string[] = [];
  for (let ply = 0; ply < 160 && !game.isGameOver(); ply += 1) {
    const moves = game.moves({ verbose: true });
    const captures = moves.filter((m) => m.captured || m.promotion);
    const move = captures.length && random() < 0.5 ? captures[Math.floor(random() * captures.length)] : moves[Math.floor(random() * moves.length)];
    game.move(move);
    history.push(`${move.from}${move.to}${move.promotion ?? ''}`);
    const expected = game.history({ verbose: true }).at(-2);
    const position = kernelPositionFromInput({ fen: game.fen(), history, difficulty: 'hard' }, game);
    const actual = previousOwnMoveFromHistory(position, history);
    if (!expected) { assert.equal(actual, null); continue; }
    assert.equal(actual?.from, squareFromAlgebraic(expected.from));
    assert.equal(actual?.to, squareFromAlgebraic(expected.to));
    // A captured piece cannot move back, so only a piece still standing on its square matters.
    if (game.get(expected.to)?.color === game.turn()) assert.equal(actual?.piece, ' pnbrqk'.indexOf(expected.piece), `${expected.san}`);
  }
  const original = Chess.prototype.history;
  let replays = 0;
  Chess.prototype.history = function (this: Chess, ...args: Parameters<Chess['history']>) {
    replays += 1;
    return original.apply(this, args);
  } as Chess['history'];
  try {
    const input = { fen: play(RUY_LOPEZ).fen(), history: RUY_LOPEZ, difficulty: 'expert', timeLimitMs: 50 };
    const root = play(RUY_LOPEZ);
    replays = 0;
    assert.ok(searchKernelMove(root, input, resolveAiTuning({ openingBookEnabled: false })));
  } finally {
    Chess.prototype.history = original;
  }
  assert.equal(replays, 0, 'chess.js history() calls inside the kernel stage');
});

test('the worker keeps the kernel table across moves of one side and clears it when the side or tuning changes', async (t) => {
  const { KernelTranspositionTable } = await import('../../src/utils/chess-ai/independent/kernelTranspositionTable');
  const { ALL_FEATURES } = await import('../../src/utils/chess-ai/independent/kernelSearch');
  const { setKernelFeaturesForTesting } = await import('../../src/utils/chess-ai/independent/kernelEngine');
  setKernelFeaturesForTesting(ALL_FEATURES);
  t.after(() => setKernelFeaturesForTesting());
  const adapter = new TsEngineAdapter();
  await handleAiComputeRequest(request({ timeLimitMs: 60 }), runtime(adapter));
  const table = kernelTableForTesting()!;
  const filled = (t: InstanceType<typeof KernelTranspositionTable>) => t.occupiedSlotsForTesting();
  const afterFirst = filled(table);
  assert.ok(afterFirst > 0);
  // Same side (white to move again two plies later), same tuning: entries survive.
  const later = [...RUY_LOPEZ, 'f1e1', 'b7b5'];
  await handleAiComputeRequest(request({ fen: play(later).fen(), history: later, timeLimitMs: 1 }), runtime(adapter));
  assert.ok(filled(table) >= afterFirst, 'entries survive a later move of the same side');
  // The other side to move: the scores' perspective changes, so the table starts empty.
  const black = [...RUY_LOPEZ, 'f1e1'];
  await handleAiComputeRequest(request({ fen: play(black).fen(), history: black, timeLimitMs: 1 }), runtime(adapter));
  assert.ok(filled(table) < afterFirst, 'cleared for the other side');
  assert.equal(kernelTableForTesting(), table);
});

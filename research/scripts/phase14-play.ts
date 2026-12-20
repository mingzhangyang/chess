// Bundle this entry as Node ESM. Each worker owns its own engine module graph.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { Chess } from 'chess.js';
import { clearCountermoves, clearHistory, clearTranspositionTable, getLastSearchDiagnostics, resetOpeningState } from '../../src/utils/chessAI';
import { describeGameResult } from '../../src/utils/gameResult';
import { clearLoadedKernelSearchTable, TsEngineAdapter } from '../../src/workers/tsEngineAdapter';
import { maxPlies, schedule, timeLimitMs } from './phase14';

type Request = { seed?: number; difficulty: string; fen: string; history: string[] };

if (parentPort) {
  let entered = false;
  const adapter = new TsEngineAdapter({ kernelHooks: { onPosition: () => { entered = true; } } });
  parentPort.on('message', async ({ seed, ...input }: Request) => {
    if (seed !== undefined) {
      clearTranspositionTable();
      clearLoadedKernelSearchTable();
      clearHistory();
      clearCountermoves();
      resetOpeningState();
      let state = seed;
      Math.random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    }
    entered = false;
    const start = performance.now();
    const san = await adapter.computeBestMove({
      ...input, timeLimitMs, tuning: { openingBookEnabled: false },
      ...(workerData ? { tsSearchKernel: 'independent' as const } : {}),
    });
    const ms = Math.round(performance.now() - start);
    const { completedDepth, partialDepth, nodes, qNodes } = getLastSearchDiagnostics();
    assert.ok(san);
    assert.equal(entered, workerData && input.difficulty !== 'easy');
    assert.equal(nodes + qNodes > 0, input.difficulty !== 'easy');
    parentPort!.postMessage({ san, metrics: [ms, completedDepth, partialDepth, Number(entered)] });
  });
} else {
  const shard = Number(process.argv[2]);
  const dir = process.argv[3];
  assert.ok(Number.isInteger(shard) && shard >= 0 && shard < 4 && dir);
  mkdirSync(dir, { recursive: true });
  const path = dir + '/shard-' + shard + '.jsonl';
  const ids = schedule.map((_, i) => i).filter(i => (i >> 1) % 4 === shard);
  const done = existsSync(path) ? readFileSync(path, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line).id) : [];
  assert.deepEqual(done, ids.slice(0, done.length));
  const engines = [false, true].map(workerData => new Worker(new URL(import.meta.url), { workerData }));
  try {
    for (const id of ids.slice(done.length)) {
      const spec = schedule[id];
      const started = new Date().toISOString();
      const game = new Chess();
      const history = [...spec.opening];
      for (const move of history) game.move(move);
      const samples: number[][] = [];
      while (!describeGameResult(game, null) && history.length < maxPlies) {
        const engine = engines[Number(game.turn() === spec.color)];
        const seed = samples.length < 2 ? spec.seed[game.turn()] : undefined;
        engine.postMessage({ difficulty: spec.level, seed, fen: game.fen(), history });
        const [{ san, metrics }] = await once(engine, 'message');
        history.push(game.move(san).lan);
        samples.push(metrics);
      }
      const result = describeGameResult(game, null);
      const record = { id, ...spec, started, finished: new Date().toISOString(), timeLimitMs,
        moves: history.slice(spec.opening.length), samples, winner: result?.winner ?? null,
        reason: result?.reason ?? 'maxPlies' };
      appendFileSync(path, JSON.stringify(record) + '\n');
      console.log(record.finished, id, spec.level, history.length);
    }
  } finally {
    await Promise.all(engines.map(worker => worker.terminate()));
  }
}

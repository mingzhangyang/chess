import assert from 'node:assert/strict';
import test from 'node:test';
import type { EngineAdapterComputeInput } from '../../src/workers/engineAdapter';
import { handleAiComputeRequest, isAiComputeRequest, type AiWorkerRuntimeDeps } from '../../src/workers/aiWorkerRuntime';
import { StockfishWasmAdapter } from '../../src/workers/stockfishWasmAdapter';
import { RATED_REPLY_MIN_MS } from '../../src/utils/aiWorkerPolicy';
import { RATED_OPPONENTS, STOCKFISH_MAX_ELO, STOCKFISH_MIN_ELO, STOCKFISH_ELO_NODES, getRatedOpponent } from '../../src/utils/ratedOpponents';

const request = (opponentRating: unknown) => ({
  type: 'compute-best-move',
  requestId: 1,
  fen: 'start',
  difficulty: 'rated',
  backend: 'stockfish-wasm',
  opponentRating,
});
const weakest = RATED_OPPONENTS[0];
const mixed = RATED_OPPONENTS.find(({ easyMoveShare }) => easyMoveShare > 0 && easyMoveShare < 1)!;
const strongest = RATED_OPPONENTS.at(-1)!;

const recorder = (random: number, failingBackend?: string) => {
  const calls: Array<{ backend: string; input: EngineAdapterComputeInput }> = [];
  const waits: number[] = [];
  const deps: Partial<AiWorkerRuntimeDeps> = {
    random: () => random,
    wait: async (ms) => { waits.push(ms); },
    getAdapter: (backend) => ({
      init: () => {},
      dispose: () => {},
      computeBestMove: (input) => {
        calls.push({ backend, input });
        if (backend === failingBackend) throw new Error('engine down');
        return 'e4';
      },
    }),
  };
  return { calls, waits, deps };
};

test('rated opponents climb in steps small enough to match any player', () => {
  RATED_OPPONENTS.forEach((opponent, index) => {
    assert.equal(getRatedOpponent(opponent.rating), opponent);
    if (index === 0) return;
    const step = opponent.rating - RATED_OPPONENTS[index - 1].rating;
    assert.equal(step, 150, `step before ${opponent.rating}`);
    // Every step has a stronger Stockfish, or the same one with fewer easy moves.
    const previous = RATED_OPPONENTS[index - 1];
    assert.ok(opponent.stockfishElo > previous.stockfishElo
      || (opponent.stockfishElo === previous.stockfishElo && opponent.easyMoveShare < previous.easyMoveShare), String(opponent.rating));
  });
  for (const { stockfishElo, easyMoveShare } of RATED_OPPONENTS) {
    // Stockfish ignores a value outside its range and would keep the last one.
    assert.ok(stockfishElo >= STOCKFISH_MIN_ELO && stockfishElo <= STOCKFISH_MAX_ELO);
    assert.ok(easyMoveShare >= 0 && easyMoveShare < 1);
  }
  assert.equal(getRatedOpponent(1351), undefined);
});

test('the worker accepts only known ratings, and only for rated games', () => {
  for (const { rating } of RATED_OPPONENTS) assert.equal(isAiComputeRequest(request(rating)), true);
  for (const rating of [undefined, null, '1350', NaN, 0, 1351, 9999]) {
    assert.equal(isAiComputeRequest(request(rating)), false, String(rating));
  }
  assert.equal(isAiComputeRequest({ ...request(strongest.rating), difficulty: 'expert' }), false);
});

test('a rated opponent plays Stockfish at its measured setting', async () => {
  const { calls, deps } = recorder(0);
  const response = await handleAiComputeRequest(request(strongest.rating), deps);
  assert.equal(response?.bestMove, 'e4');
  assert.deepEqual(calls.map(({ backend }) => backend), ['stockfish-wasm']);
  assert.equal(calls[0].input.stockfishElo, strongest.stockfishElo);
  assert.notEqual(strongest.stockfishElo, strongest.rating, 'the setting is not the rating');
});

test('weaker opponents mix in moves of the easy level at their calibrated share', async () => {
  const easy = recorder(mixed.easyMoveShare - 0.01);
  await handleAiComputeRequest(request(mixed.rating), easy.deps);
  assert.deepEqual(easy.calls.map(({ backend, input }) => [backend, input.difficulty]), [['ts', 'easy']]);
  // An instant reply would give the weak moves away.
  assert.deepEqual(easy.waits, [RATED_REPLY_MIN_MS]);

  const engine = recorder(mixed.easyMoveShare);
  await handleAiComputeRequest(request(mixed.rating), engine.deps);
  assert.deepEqual(engine.calls.map(({ backend, input }) => [backend, input.stockfishElo]), [['stockfish-wasm', mixed.stockfishElo]]);
  assert.ok(weakest.easyMoveShare >= mixed.easyMoveShare);
});

test('a rated game reports an engine failure instead of switching to another engine', async () => {
  // Another engine has another strength, which would make the result wrong.
  const { calls, deps } = recorder(0.999, 'stockfish-wasm');
  const response = await handleAiComputeRequest(request(strongest.rating), deps);
  assert.equal(response?.bestMove, null);
  assert.equal(response?.error, 'engine down');
  assert.equal(calls.length, 1);
});

test('the adapter plays an Elo with a fixed amount of search on one thread and restores the skill level afterwards', async () => {
  const commands: string[] = [];
  const adapter = new StockfishWasmAdapter({
    resolveThreads: () => 4,
    createEngine: async (onLine) => ({
      terminate: () => {},
      postMessage: (command) => {
        commands.push(command);
        const answer = command === 'uci' ? 'uciok' : command === 'isready' ? 'readyok' : command.startsWith('go ') ? 'bestmove e2e4' : '';
        if (answer) setTimeout(() => onLine(answer), 0);
      },
    }),
  });
  const options = () => commands.filter((command) => /LimitStrength|UCI_Elo|Skill Level|Threads/.test(command)).map((command) => command.replace('setoption name ', ''));

  await adapter.computeBestMove({ fen: 'start', difficulty: 'rated', stockfishElo: 1500 });
  // The first one is the general setup. The device's cores must not change a known strength.
  assert.deepEqual(options(), ['Threads value 4', 'Threads value 1', 'UCI_LimitStrength value true', 'UCI_Elo value 1500']);
  const search = commands.at(-1)!;
  assert.match(search, new RegExp(`^go nodes ${STOCKFISH_ELO_NODES} movetime \\d+$`));
  await adapter.computeBestMove({ fen: 'start', difficulty: 'rated', stockfishElo: 1500 });
  assert.equal(options().length, 4, 'unchanged strength is not sent again');
  await adapter.computeBestMove({ fen: 'start', difficulty: 'expert' });
  assert.deepEqual(options().slice(4), ['Threads value 4', 'UCI_LimitStrength value false', 'Skill Level value 15']);
  assert.match(commands.at(-1)!, /^go movetime 3200$/);
  adapter.dispose();
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { TRANSLATIONS } from '../../src/i18n/translations';
import { SUPPORTED_LANGUAGES } from '../../src/i18n/language';
import {
  STOCKFISH_LEVELS,
  STOCKFISH_WORKER_RESPONSE_GRACE_MS,
  isStockfishDifficulty,
  isStockfishSkillAdjustable,
  resolveAiSearchTimeMs,
  resolveAiWorkerCount,
  resolveAiWorkerResponseTimeoutMs,
  resolveStockfishDefaultMoveTimeMs,
  resolveStockfishMaxMoveTimeMs,
  resolveStockfishSkill,
} from '../../src/utils/aiWorkerPolicy';
import { EMERGENCY_TS_FALLBACK_TIME_MS, isAiComputeRequest, resolveAiFallbackTimeLimit } from '../../src/workers/aiWorkerRuntime';
import { StockfishWasmAdapter } from '../../src/workers/stockfishWasmAdapter';
import { pickMoveFromTopBand, resolveSearchTimeLimit, DEFAULT_AI_TUNING } from '../../src/utils/chessAI';
import { persistSinglePlayerGame, readSavedSinglePlayerGame } from '../../src/utils/singlePlayerSavedGame';
import { Chess } from 'chess.js';

const read = (file: string): string => readFileSync(path.resolve(process.cwd(), file), 'utf8');

test('Stockfish presets lock both engine parameters and watchdog budgets', () => {
  for (const [level, skill, ms] of [
    ['expert', 15, 3200], ['grandmaster', 18, 8000], ['wcd', 20, 15000],
  ] as const) {
    assert.equal(isStockfishSkillAdjustable(level), false);
    assert.equal(resolveStockfishSkill(level, 1), skill);
    assert.equal(resolveStockfishDefaultMoveTimeMs(level), ms);
    assert.equal(resolveStockfishMaxMoveTimeMs(level), ms);
    for (const requested of [200, 60000, NaN, undefined]) {
      assert.equal(resolveAiSearchTimeMs('stockfish-wasm', level, requested), ms);
      assert.equal(resolveAiWorkerResponseTimeoutMs('stockfish-wasm', level, requested), ms + STOCKFISH_WORKER_RESPONSE_GRACE_MS);
      assert.equal(resolveAiFallbackTimeLimit(level, requested, 100), ms - 100);
    }
    assert.equal(resolveAiWorkerCount('stockfish-wasm', level, true, 16), 1);
  }
  assert.equal(resolveSearchTimeLimit('grandmaster', undefined), 8000);
});

test('only Custom allows separate adjustments', () => {
  assert.equal(isStockfishSkillAdjustable('custom'), true);
  assert.equal(resolveStockfishSkill('custom', 7), 7);
  assert.equal(resolveAiSearchTimeMs('stockfish-wasm', 'custom', 12000), 12000);
  assert.equal(resolveAiSearchTimeMs('stockfish-wasm', 'custom', 90000), 60000);
  assert.equal(isAiComputeRequest({ type: 'compute-best-move', requestId: 1, fen: 'start', difficulty: 'custom' }), true);
});

test('only table entries route to Stockfish, never inherited object keys', () => {
  for (const level of ['expert', 'grandmaster', 'wcd']) assert.equal(isStockfishDifficulty(level), true, level);
  for (const level of ['easy', 'medium', 'hard', 'unknown', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(isStockfishDifficulty(level), false, level);
    assert.equal(isStockfishSkillAdjustable(level), false, level);
  }
});

test('the worker accepts Grand Master requests and falls back within its budget', () => {
  const request = { type: 'compute-best-move', requestId: 1, fen: 'start', difficulty: 'grandmaster' };
  assert.equal(isAiComputeRequest(request), true);
  assert.equal(isAiComputeRequest({ ...request, difficulty: 'grandmasters-of-chess' }), false);
  assert.equal(resolveAiFallbackTimeLimit('grandmaster', undefined, 100), 7_900);
  assert.equal(resolveAiFallbackTimeLimit('grandmaster', 90_000, 25_000), EMERGENCY_TS_FALLBACK_TIME_MS);
  assert.equal(resolveAiFallbackTimeLimit('grandmaster', 30_000, 30_000), EMERGENCY_TS_FALLBACK_TIME_MS);
});

class FakeEngine {
  readonly commands: string[] = [];
  private listener: ((line: string) => void) | null = null;
  addMessageListener(listener: (line: string) => void): void { this.listener = listener; }
  removeMessageListener(): void { this.listener = null; }
  postMessage(command: string): void {
    this.commands.push(command);
    if (command === 'uci') this.listener?.('uciok');
    else if (command === 'isready') this.listener?.('readyok');
    else if (command.startsWith('go ')) this.listener?.('bestmove e2e4');
  }
  terminate(): void {}
}

test('the Stockfish adapter plays Grand Master at skill 18 for 8 seconds despite overrides', async () => {
  const engine = new FakeEngine();
  const adapter = new StockfishWasmAdapter({ createFactory: async () => async () => engine as never, initTimeoutMs: 200 });
  await adapter.computeBestMove({ fen: 'start', difficulty: 'grandmaster', stockfishSkillLevel: 3 });
  assert.ok(engine.commands.includes('setoption name Skill Level value 18'), 'the skill override is ignored');
  assert.ok(!engine.commands.includes('setoption name Skill Level value 3'));
  assert.ok(engine.commands.includes('go movetime 8000'));
  await adapter.computeBestMove({ fen: 'start', difficulty: 'grandmaster', timeLimitMs: 90_000 });
  assert.deepEqual(engine.commands.filter(c => c.startsWith('go ')), ['go movetime 8000', 'go movetime 8000']);
  adapter.dispose();
});

test('Grand Master always plays the top-scored move without randomization', () => {
  const scored = [{ move: 'b', score: 95 }, { move: 'a', score: 100 }, { move: 'c', score: 99 }];
  const move = pickMoveFromTopBand(scored, 'grandmaster', false, DEFAULT_AI_TUNING, () => {
    throw new Error('Grand Master selection must be deterministic');
  });
  assert.equal(move, 'a');
});

// Games of the level test are saved with the test instead (ratingTest.test.ts).
for (const level of Object.keys(STOCKFISH_LEVELS).filter((name) => name !== 'rated')) test(`save and resume ${level}`, () => {
  const storage = new Map<string, string>();
  const game = new Chess();
  game.move('e4');
  persistSinglePlayerGame({
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value); },
    removeItem: (key) => { storage.delete(key); },
  }, game, level, 'w', 1);
  const saved = readSavedSinglePlayerGame({ getItem: (key) => storage.get(key) ?? null, setItem() {}, removeItem() {} });
  assert.equal(saved?.difficulty, level);
});

test('every language labels Grand Master and describes each Stockfish level', () => {
  for (const language of SUPPORTED_LANGUAGES) {
    const dictionary = TRANSLATIONS[language] as unknown as {
      difficulty: Record<string, string>;
      lobby: { difficultyHelp: Record<string, string> };
    };
    assert.ok(dictionary.difficulty.grandmaster?.length > 0, `${language} difficulty.grandmaster`);
    for (const level of Object.keys(STOCKFISH_LEVELS)) {
      assert.ok(dictionary.difficulty[level]?.length > 0, `${language} difficulty.${level}`);
    }
  }
  const en = TRANSLATIONS.en as unknown as { difficulty: Record<string, string> };
  assert.equal(en.difficulty.grandmaster, 'Grand Master');
});

test('the lobby lists Grand Master between expert and WCD', () => {
  const levels = [...read('src/components/DifficultyLadder.tsx').matchAll(/\{ value: '(\w+)'/g)].map(([, value]) => value);
  assert.deepEqual(levels, ['easy', 'medium', 'hard', 'expert', 'grandmaster', 'wcd', 'custom']);
});

test('no module compares against a single Stockfish difficulty any more', () => {
  const files = ['src/utils/aiWorkerPolicy.ts', 'src/utils/chessAI.ts', 'src/workers/aiWorkerRuntime.ts', 'src/workers/stockfishWasmAdapter.ts', 'src/components/SinglePlayerRoom.tsx'];
  for (const file of files) assert.doesNotMatch(read(file), /difficulty (?:===|!==) 'wcd'/, file);
  for (const file of files.slice(1)) assert.doesNotMatch(read(file), /difficulty (?:===|!==) 'expert'/, file);
});

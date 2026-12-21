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
  resolveStockfishMoveTimeStorageKey,
} from '../../src/utils/aiWorkerPolicy';
import { EMERGENCY_TS_FALLBACK_TIME_MS, isAiComputeRequest, resolveAiFallbackTimeLimit } from '../../src/workers/aiWorkerRuntime';
import { StockfishWasmAdapter } from '../../src/workers/stockfishWasmAdapter';
import { pickMoveFromTopBand, resolveSearchTimeLimit, DEFAULT_AI_TUNING } from '../../src/utils/chessAI';
import { persistSinglePlayerGame, readSavedSinglePlayerGame } from '../../src/utils/singlePlayerSavedGame';
import { Chess } from 'chess.js';

const read = (file: string): string => readFileSync(path.resolve(process.cwd(), file), 'utf8');

test('the Stockfish levels rise from Expert through Grand Master to WCD', () => {
  assert.deepEqual(Object.keys(STOCKFISH_LEVELS), ['expert', 'grandmaster', 'wcd']);
  const levels = Object.values(STOCKFISH_LEVELS);
  for (let index = 1; index < levels.length; index += 1) {
    assert.ok(levels[index].defaultMoveTimeMs > levels[index - 1].defaultMoveTimeMs);
    assert.ok(levels[index].maxMoveTimeMs > levels[index - 1].maxMoveTimeMs);
  }
  for (const level of levels) assert.ok(level.defaultMoveTimeMs <= level.maxMoveTimeMs);
  assert.deepEqual(STOCKFISH_LEVELS.grandmaster, { defaultMoveTimeMs: 8_000, maxMoveTimeMs: 30_000, skillAdjustable: false });
});

test('Expert and WCD keep their previous budgets', () => {
  assert.equal(resolveStockfishDefaultMoveTimeMs('expert'), 3_200);
  assert.equal(resolveStockfishMaxMoveTimeMs('expert'), 20_000);
  assert.equal(resolveStockfishDefaultMoveTimeMs('wcd'), 15_000);
  assert.equal(resolveStockfishMaxMoveTimeMs('wcd'), 60_000);
  // Unknown and TS difficulties fall back to the Expert budget, as before.
  assert.equal(resolveStockfishDefaultMoveTimeMs('hard'), 3_200);
  assert.equal(resolveStockfishMaxMoveTimeMs('nope'), 20_000);
});

test('only table entries route to Stockfish, never inherited object keys', () => {
  for (const level of ['expert', 'grandmaster', 'wcd']) assert.equal(isStockfishDifficulty(level), true, level);
  for (const level of ['easy', 'medium', 'hard', 'unknown', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(isStockfishDifficulty(level), false, level);
    assert.equal(isStockfishSkillAdjustable(level), true, `${level} is not a fixed-skill level`);
  }
});

test('Grand Master and WCD fix the skill level, Expert lets the player change it', () => {
  assert.equal(isStockfishSkillAdjustable('expert'), true);
  assert.equal(isStockfishSkillAdjustable('grandmaster'), false);
  assert.equal(isStockfishSkillAdjustable('wcd'), false);
});

test('Grand Master thinks 8 seconds by default and at most 30', () => {
  assert.equal(resolveAiSearchTimeMs('stockfish-wasm', 'grandmaster'), 8_000);
  assert.equal(resolveAiSearchTimeMs('stockfish-wasm', 'grandmaster', 12_000), 12_000);
  assert.equal(resolveAiSearchTimeMs('stockfish-wasm', 'grandmaster', 90_000), 30_000);
  assert.equal(resolveAiSearchTimeMs('stockfish-wasm', 'grandmaster', Number.NaN), 8_000);
  assert.equal(resolveAiWorkerResponseTimeoutMs('stockfish-wasm', 'grandmaster', Number.NaN), 8_000 + STOCKFISH_WORKER_RESPONSE_GRACE_MS);
  assert.equal(resolveAiWorkerCount('stockfish-wasm', 'grandmaster', true, 16), 1);
  assert.equal(resolveAiSearchTimeMs('ts', 'grandmaster'), 8_000, 'TS fallback gets the same budget');
  assert.equal(resolveSearchTimeLimit('grandmaster', undefined), 8_000);
});

test('think-time settings keep Expert and WCD keys and give Grand Master its own', () => {
  assert.equal(resolveStockfishMoveTimeStorageKey('expert'), 'single-player-stockfish-movetime');
  assert.equal(resolveStockfishMoveTimeStorageKey('wcd'), 'single-player-stockfish-movetime-wcd');
  assert.equal(resolveStockfishMoveTimeStorageKey('grandmaster'), 'single-player-stockfish-movetime-grandmaster');
  assert.equal(resolveStockfishMoveTimeStorageKey('easy'), 'single-player-stockfish-movetime');
});

test('the worker accepts Grand Master requests and falls back within its budget', () => {
  const request = { type: 'compute-best-move', requestId: 1, fen: 'start', difficulty: 'grandmaster' };
  assert.equal(isAiComputeRequest(request), true);
  assert.equal(isAiComputeRequest({ ...request, difficulty: 'grandmasters-of-chess' }), false);
  assert.equal(resolveAiFallbackTimeLimit('grandmaster', undefined, 100), 7_900);
  assert.equal(resolveAiFallbackTimeLimit('grandmaster', 90_000, 25_000), 5_000);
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

test('the Stockfish adapter plays Grand Master at full strength for 8 seconds, capped at 30', async () => {
  const engine = new FakeEngine();
  const adapter = new StockfishWasmAdapter({ createFactory: async () => async () => engine as never, initTimeoutMs: 200 });
  await adapter.computeBestMove({ fen: 'start', difficulty: 'grandmaster', stockfishSkillLevel: 3 });
  assert.ok(engine.commands.includes('setoption name Skill Level value 20'), 'the skill override is ignored');
  assert.ok(!engine.commands.includes('setoption name Skill Level value 3'));
  assert.ok(engine.commands.includes('go movetime 8000'));
  await adapter.computeBestMove({ fen: 'start', difficulty: 'grandmaster', timeLimitMs: 90_000 });
  assert.ok(engine.commands.includes('go movetime 30000'));
  adapter.dispose();
});

test('Grand Master always plays the top-scored move without randomization', () => {
  const scored = [{ move: 'b', score: 95 }, { move: 'a', score: 100 }, { move: 'c', score: 99 }];
  const move = pickMoveFromTopBand(scored, 'grandmaster', false, DEFAULT_AI_TUNING, () => {
    throw new Error('Grand Master selection must be deterministic');
  });
  assert.equal(move, 'a');
});

test('a Grand Master game can be saved and resumed', () => {
  const storage = new Map<string, string>();
  const game = new Chess();
  game.move('e4');
  persistSinglePlayerGame({
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value); },
    removeItem: (key) => { storage.delete(key); },
  }, game, 'grandmaster', 'w', 1);
  const saved = readSavedSinglePlayerGame({ getItem: (key) => storage.get(key) ?? null, setItem() {}, removeItem() {} });
  assert.equal(saved?.difficulty, 'grandmaster');
});

test('every language labels Grand Master and describes each Stockfish level', () => {
  for (const language of SUPPORTED_LANGUAGES) {
    const dictionary = TRANSLATIONS[language] as unknown as {
      difficulty: Record<string, string>;
      single: { stockfishNote: Record<string, string> };
    };
    assert.ok(dictionary.difficulty.grandmaster?.length > 0, `${language} difficulty.grandmaster`);
    for (const level of Object.keys(STOCKFISH_LEVELS)) {
      assert.ok(dictionary.single.stockfishNote[level]?.length > 0, `${language} single.stockfishNote.${level}`);
    }
  }
  const en = TRANSLATIONS.en as unknown as { difficulty: Record<string, string> };
  assert.equal(en.difficulty.grandmaster, 'Grand Master');
});

test('the lobby lists Grand Master between expert and WCD', () => {
  const lobby = read('src/components/Lobby.tsx');
  assert.match(lobby, /<option value="expert">[^\n]*\n\s*<option value="grandmaster">\{t\('difficulty\.grandmaster'\)\}<\/option>\n\s*<option value="wcd">/);
});

test('the room reads fixed skill, think-time cap and note from the level table, not from one difficulty', () => {
  const room = read('src/components/SinglePlayerRoom.tsx');
  assert.doesNotMatch(room, /isWcd|=== 'wcd'/);
  assert.match(room, /isStockfishSkillAdjustable\(difficulty\)/);
  assert.match(room, /resolveStockfishMoveTimeStorageKey\(difficulty\)/);
  assert.match(room, /t\(`single\.stockfishNote\.\$\{difficulty\}`\)/);
  assert.match(room, /skillAdjustable \? clampNumber\(stockfishSkillSlider, 0, 20\) : 20/);
});

test('no module compares against a single Stockfish difficulty any more', () => {
  const files = ['src/utils/aiWorkerPolicy.ts', 'src/utils/chessAI.ts', 'src/workers/aiWorkerRuntime.ts', 'src/workers/stockfishWasmAdapter.ts', 'src/components/SinglePlayerRoom.tsx'];
  for (const file of files) assert.doesNotMatch(read(file), /difficulty (?:===|!==) 'wcd'/, file);
  // Only the policy keeps 'expert' special: Expert's think-time setting keeps its original storage key.
  for (const file of files.slice(1)) assert.doesNotMatch(read(file), /difficulty (?:===|!==) 'expert'/, file);
});

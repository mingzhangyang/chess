import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { TRANSLATIONS as translations } from '../../src/i18n/translations';
import { isStockfishDifficulty, isStockfishSkillAdjustable, resolveStockfishMoveTimeStorageKey } from '../../src/utils/aiWorkerPolicy';

const read = (file: string): string => readFileSync(path.resolve(process.cwd(), file), 'utf8');

test('only expert, Grand Master and WCD route to Stockfish', () => {
  assert.equal(isStockfishDifficulty('expert'), true);
  assert.equal(isStockfishDifficulty('grandmaster'), true);
  assert.equal(isStockfishDifficulty('wcd'), true);
  for (const level of ['easy', 'medium', 'hard', 'unknown']) assert.equal(isStockfishDifficulty(level), false);
});

test('every language labels the WCD difficulty', () => {
  for (const [language, dictionary] of Object.entries(translations)) {
    const label = (dictionary as { difficulty: Record<string, string> }).difficulty.wcd;
    assert.ok(label && label.length > 0, `${language} is missing difficulty.wcd`);
    assert.match(label, /WCD/, `${language} label should carry the WCD abbreviation`);
  }
});

test('the lobby offers WCD last', () => {
  const lobby = read('src/components/Lobby.tsx');
  assert.match(lobby, /<option value="grandmaster">[^\n]*\n\s*<option value="wcd">\{t\('difficulty\.wcd'\)\}<\/option>/);
});

test('WCD pins full strength and keeps its own think-time setting', () => {
  const room = read('src/components/SinglePlayerRoom.tsx');
  assert.match(room, /skillAdjustable \? clampNumber\(stockfishSkillSlider, 0, 20\) : 20/);
  assert.equal(resolveStockfishMoveTimeStorageKey('wcd'), 'single-player-stockfish-movetime-wcd');
  assert.equal(isStockfishSkillAdjustable('wcd'), false);
});

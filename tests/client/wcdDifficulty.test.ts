import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { TRANSLATIONS as translations } from '../../src/i18n/translations';
import { isStockfishDifficulty, isStockfishSkillAdjustable, resolveStockfishSkill } from '../../src/utils/aiWorkerPolicy';

const read = (file: string): string => readFileSync(path.resolve(process.cwd(), file), 'utf8');

test('expert, Grand Master, WCD and Custom route to Stockfish', () => {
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

test('the lobby offers WCD after Grand Master', () => {
  const ladder = read('src/components/DifficultyLadder.tsx');
  assert.match(ladder, /value: 'grandmaster'[^\n]*\n\s*\{ value: 'wcd'/);
  assert.match(read('src/components/Lobby.tsx'), /<DifficultyLadder value=\{difficulty\}/);
});

test('WCD pins full strength even after changing Custom', () => {
  assert.equal(resolveStockfishSkill('wcd', 0), 20);
  assert.equal(isStockfishSkillAdjustable('wcd'), false);
});

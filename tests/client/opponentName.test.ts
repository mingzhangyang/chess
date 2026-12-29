import assert from 'node:assert/strict';
import test from 'node:test';
import { OPPONENT_NAMES, pickOpponentName } from '../../src/utils/opponentName';

test('opponent names are unique, non-empty and short enough for the status bar', () => {
  assert.ok(OPPONENT_NAMES.length >= 20);
  assert.equal(new Set(OPPONENT_NAMES).size, OPPONENT_NAMES.length);
  for (const name of OPPONENT_NAMES) {
    assert.ok(name.trim().length > 0);
    assert.ok(name.length <= 24, `${name} is too long`);
  }
});

test('OnlineBob is one of the opponent names', () => {
  assert.ok((OPPONENT_NAMES as readonly string[]).includes('OnlineBob'));
});

test('pickOpponentName maps the random source onto the list, including both ends', () => {
  assert.equal(pickOpponentName(() => 0), OPPONENT_NAMES[0]);
  assert.equal(pickOpponentName(() => 0.999999), OPPONENT_NAMES[OPPONENT_NAMES.length - 1]);
});

test('pickOpponentName defaults to Math.random and always returns a listed name', () => {
  for (let i = 0; i < 50; i += 1) assert.ok((OPPONENT_NAMES as readonly string[]).includes(pickOpponentName()));
});

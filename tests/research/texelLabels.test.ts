import assert from 'node:assert/strict';
import test from 'node:test';
import { expectedScore, whiteCentipawns } from '../../research/scripts/texel/label';

test('Stockfish scores are read from White\'s side', () => {
  const info = 'info depth 9 seldepth 12 multipv 1 score cp 57 nodes 4021 nps 500000 pv e2e4';
  assert.equal(whiteCentipawns(info, 'w'), 57);
  assert.equal(whiteCentipawns(info, 'b'), -57);
  assert.ok(whiteCentipawns('info depth 9 score mate 3 nodes 10', 'w')! > 2000);
  assert.ok(whiteCentipawns('info depth 9 score mate -3 nodes 10', 'w')! < -2000);
  assert.ok(whiteCentipawns('info depth 9 score mate -3 nodes 10', 'b')! > 2000);
  assert.equal(whiteCentipawns('info depth 9 currmove e2e4', 'w'), undefined);
  // Only a bound of the score: the exact one comes with another line.
  assert.equal(whiteCentipawns('info depth 9 score cp 57 lowerbound nodes 4021', 'w'), undefined);
});

test('a Stockfish score becomes an expected game score between 0 and 1', () => {
  assert.equal(expectedScore(0), 0.5);
  assert.ok(expectedScore(100) > 0.55 && expectedScore(100) < 0.65);
  assert.ok(Math.abs(expectedScore(150) + expectedScore(-150) - 1) < 1e-9);
  assert.ok(expectedScore(3000) > 0.99 && expectedScore(3000) <= 1);
});

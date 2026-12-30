import assert from 'node:assert/strict';
import test from 'node:test';
import { getFamousGame } from '../../src/data/famousGames';
import { famousGameLength } from '../../src/utils/famousGameLength';

test('a famous game is as long as its last move number', () => {
  // 82 halfmoves from the standard start.
  assert.equal(famousGameLength(getFamousGame('byrne-fischer-1956')!), 41);
  // From a diagram at move 27 with White to move, seven halfmoves end on move 30.
  assert.equal(famousGameLength(getFamousGame('smothered-mate')!), 30);
  // The Opera Game ends with White's 17th move.
  assert.equal(famousGameLength(getFamousGame('opera-1858')!), 17);
});

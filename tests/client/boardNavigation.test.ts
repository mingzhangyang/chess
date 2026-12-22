import test from 'node:test';
import assert from 'node:assert/strict';
import { adjacentSquare } from '../../src/utils/boardNavigation';

test('arrows follow the displayed orientation and stop at edges', () => {
  for (const [key, white, black] of [
    ['ArrowLeft', 'c4', 'e4'], ['ArrowRight', 'e4', 'c4'],
    ['ArrowUp', 'd5', 'd3'], ['ArrowDown', 'd3', 'd5'],
  ]) {
    assert.equal(adjacentSquare('d4', key, 'white'), white);
    assert.equal(adjacentSquare('d4', key, 'black'), black);
  }
  assert.equal(adjacentSquare('a1', 'ArrowLeft', 'white'), 'a1');
  assert.equal(adjacentSquare('h8', 'ArrowDown', 'black'), 'h8');
  assert.equal(adjacentSquare('a1', 'Tab', 'white'), undefined);
});

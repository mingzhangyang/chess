import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { isPremoveTarget, resolvePremove, roomStateKeepsPremove, type Premove } from '../../src/utils/premove';

test('a premove allows future captures, castling and pawn pushes, not impossible geometry', () => {
  const game = new Chess();
  assert.ok(isPremoveTarget(game, 'e7', 'e5'));
  assert.ok(isPremoveTarget(game, 'e7', 'd6'));
  assert.ok(isPremoveTarget(game, 'g8', 'f6'));
  assert.ok(!isPremoveTarget(game, 'e7', 'e8'));
  assert.ok(!isPremoveTarget(game, 'g8', 'g6'));
  assert.ok(!isPremoveTarget(game, 'e2', 'e4'));
  assert.ok(!isPremoveTarget(game, 'a5', 'a6'));
  assert.ok(isPremoveTarget(new Chess('r3k2r/8/8/8/8/8/8/4K3 w kq - 0 1'), 'e8', 'g8'));
});

test('only execute after the exact queued position and only on a legal reply', () => {
  const game = new Chess();
  const queue: Premove = { from: 'e7', to: 'e5', color: 'b', fen: game.fen(), epoch: 8 };
  assert.equal(resolvePremove(queue, game, 'b', undefined, 8), 'wait');
  assert.equal(resolvePremove(queue, game, 'w', undefined, 8), 'clear');
  game.move('e4');
  assert.equal(resolvePremove(queue, game, 'b', queue.fen, 8), 'play');
  assert.equal(resolvePremove(queue, game, 'b', undefined, 8), 'clear');
  assert.equal(resolvePremove(queue, game, 'b', queue.fen, 9), 'clear');
  assert.equal(resolvePremove({ ...queue, to: 'd6' }, game, 'b', queue.fen, 8), 'clear');
  assert.equal(resolvePremove({ ...queue, to: null }, game, 'b', queue.fen, 8), 'clear');
  assert.deepEqual(game.history(), ['e4']);
});

test('an intervening check cancels a normal premove that fails to answer it', () => {
  const game = new Chess();
  for (const move of ['e4', 'd5']) game.move(move);
  const queue: Premove = { from: 'e7', to: 'e5', color: 'b', fen: game.fen(), epoch: 0 };
  game.move('Bb5+');
  assert.equal(resolvePremove(queue, game, 'b', queue.fen, 0), 'clear');
});

test('a room-state that changes no position or seat keeps the premove', () => {
  const current = { color: 'b' as const, history: ['start', 'after-e4'] };
  // Anyone joining or leaving rebroadcasts the unchanged room.
  assert.ok(roomStateKeepsPremove(current, { color: 'b', history: ['start', 'after-e4'] }));
  // The retained window can differ in length without changing the live move.
  assert.ok(roomStateKeepsPremove(current, { color: 'b', history: ['older', 'start', 'after-e4'] }));
  assert.ok(!roomStateKeepsPremove(current, { color: 'w', history: current.history }));
  assert.ok(!roomStateKeepsPremove(current, { color: null, history: current.history }));
  assert.ok(!roomStateKeepsPremove(current, { color: 'b', history: ['start'] }));
  assert.ok(!roomStateKeepsPremove(current, { color: 'b', history: ['other', 'after-e4'] }));
  assert.ok(!roomStateKeepsPremove(current, { color: 'b', history: ['start', 'after-d4'] }));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { roomStatusKey } from '../../src/utils/roomStatus';

const white = { myColor: 'w', turn: 'w', started: false, opponentMissing: false, opponentSeen: true } as const;

test('a new game says which color you have and who moves first', () => {
  assert.equal(roomStatusKey(white), 'game.startAsWhite');
  assert.equal(roomStatusKey({ ...white, myColor: 'b' }), 'game.startAsBlack');
});

test('later moves only say whose turn it is', () => {
  assert.equal(roomStatusKey({ ...white, started: true }), 'game.yourTurn');
  assert.equal(roomStatusKey({ ...white, started: true, turn: 'b' }), 'game.opponentTurn');
});

test('an opponent who left is not described as one who has yet to come', () => {
  const alone = { ...white, opponentMissing: true };
  assert.equal(roomStatusKey({ ...alone, opponentSeen: false }), 'game.waitingForOpponent');
  assert.equal(roomStatusKey(alone), 'game.opponentOffline');
  // Also on your own turn, and after a reload in mid-game.
  assert.equal(roomStatusKey({ ...alone, started: true }), 'game.opponentOffline');
  assert.equal(roomStatusKey({ ...alone, started: true, opponentSeen: false }), 'game.opponentOffline');
});

test('spectators are told that they are watching', () => {
  assert.equal(roomStatusKey({ ...white, myColor: null }), 'game.spectating');
});

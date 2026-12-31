import test from 'node:test';
import assert from 'node:assert/strict';
import { exhibitionStatus, roomStatusKey } from '../../src/utils/roomStatus';
import type { RoomUser } from '../../shared/realtimeProtocol';

const white = { myColor: 'w', turn: 'w', started: false, opponentMissing: false, opponentSeen: true, claim: null } as const;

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

test('a player whose opponent is gone learns when the win can be claimed', () => {
  const alone = { ...white, started: true, opponentMissing: true };
  assert.equal(roomStatusKey({ ...alone, claim: 'later' }), 'game.claimLater');
  assert.equal(roomStatusKey({ ...alone, claim: 'now' }), 'game.claimNow');
  // The opponent is back, although the claim has not been cleared yet.
  assert.equal(roomStatusKey({ ...white, started: true, claim: 'now' }), 'game.yourTurn');
});

test('a quiet agent is named while its move is awaited, also the first one', () => {
  const waiting = { ...white, myColor: 'b', isAwaitingQuietAgent: true } as const;
  assert.equal(roomStatusKey(waiting), 'agent.quiet');
  assert.equal(roomStatusKey({ ...waiting, started: true }), 'agent.quiet');
  assert.equal(roomStatusKey({ ...waiting, opponentMissing: true, claim: 'now' }), 'game.claimNow');
});

test('a spectator learns why the free seat cannot be taken', () => {
  assert.equal(roomStatusKey({ ...white, myColor: null, agentAwaited: true }), 'agent.seatReserved');
});

test('a player who invited an agent waits for the agent, not for just anyone', () => {
  const waiting = { ...white, opponentMissing: true, opponentSeen: false, agentAwaited: true } as const;
  assert.equal(roomStatusKey(waiting), 'agent.awaited');
  assert.equal(roomStatusKey({ ...waiting, opponentSeen: true }), 'game.opponentOffline');
  assert.equal(roomStatusKey({ ...waiting, started: true }), 'game.opponentOffline');
});

test('an exhibition says which agent it waits for', () => {
  const agent = (color: 'w' | 'b', quiet = false): RoomUser => ({ id: `agent-${color}`, name: 'Claude', role: 'player', color, agent: true, quiet });
  const watcher: RoomUser = { id: 'x', name: 'Alice', role: 'spectator', color: null };
  assert.deepEqual(exhibitionStatus([watcher], 'w'), { key: 'agent.bothAwaited' });
  assert.deepEqual(exhibitionStatus([watcher, agent('w')], 'w'), { key: 'agent.sideAwaited', color: 'b' });
  assert.equal(exhibitionStatus([watcher, agent('w'), agent('b')], 'w'), null);
  assert.deepEqual(exhibitionStatus([agent('w'), agent('b', true)], 'w'), { key: 'agent.sideQuiet', color: 'b' });
  // Its move is what holds the game up.
  assert.deepEqual(exhibitionStatus([agent('w', true), agent('b', true)], 'b'), { key: 'agent.sideQuiet', color: 'b' });
});

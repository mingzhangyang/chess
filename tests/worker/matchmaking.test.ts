import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_WAITING, MatchmakingDurableObject } from '../../worker/src/MatchmakingDurableObject';
import { isValidRoomId } from '../../shared/roomId';
import type { MatchFoundPayload } from '../../shared/realtimeProtocol';
import { captureEvents } from './logCapture';
import { recordUsage } from './usageHarness';
import {
  MockDurableObjectState, createSocketPair, findLastMessage, flushAsyncWork, parseMessages, type MockSocketEndpoint,
} from './roomHarness';

const freezeTime = (t: { mock: { timers: any } }) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  return (ms: number) => t.mock.timers.tick(ms);
};

function createQueue(state = new MockDurableObjectState(), usage = recordUsage()) {
  const queue = new MatchmakingDurableObject(state as unknown as DurableObjectState, usage.env);
  const say = (player: Player, message: string) => queue.webSocketMessage(player.server as unknown as WebSocket, message);
  return {
    queue,
    state,
    counted: usage.counted,
    /** Opens a socket the way fetch() does. */
    enter(): Player {
      const player = createSocketPair();
      queue.enter(player.server as unknown as WebSocket, '5+3');
      return player;
    },
    say,
    answer: (player: Player) => say(player, JSON.stringify({ type: 'match-ready' })),
    leave: (player: Player, code = 1000) => queue.webSocketClose(player.server as unknown as WebSocket, code),
  };
}

type Player = { client: MockSocketEndpoint; server: MockSocketEndpoint };

const checks = (player: Player) =>
  parseMessages(player.client.incoming).filter(({ type }) => type === 'match-check').length;
const matchOf = (player: Player) =>
  findLastMessage(player.client.incoming, 'match-found')?.payload as MatchFoundPayload | undefined;

test('a player alone in the queue waits', () => {
  const { enter } = createQueue();
  const alice = enter();
  assert.deepEqual(alice.client.incoming, []);
  assert.equal(alice.server.closed, null);
});

test('the waiting player confirms, then both get the same room and different colors', () => {
  const { enter, answer } = createQueue();
  const alice = enter();
  const bob = enter();
  assert.equal(checks(alice), 1);
  assert.equal(matchOf(alice), undefined);

  answer(alice);
  const [forAlice, forBob] = [matchOf(alice), matchOf(bob)];
  assert.ok(forAlice && forBob);
  assert.ok(isValidRoomId(forAlice.roomId));
  assert.equal(forBob.roomId, forAlice.roomId);
  assert.deepEqual([forAlice.color, forBob.color].sort(), ['b', 'w']);
  assert.ok(alice.server.closed && bob.server.closed);
});

test('either player can get White', (t) => {
  const colorOfFirst = (random: number) => {
    const mock = t.mock.method(Math, 'random', () => random);
    const { enter, answer } = createQueue();
    const first = enter();
    enter();
    answer(first);
    mock.mock.restore();
    return matchOf(first)?.color;
  };
  assert.deepEqual([colorOfFirst(0.1), colorOfFirst(0.9)].sort(), ['b', 'w']);
});

test('a waiting player who does not answer is passed over', () => {
  const { enter, answer } = createQueue();
  const ghost = enter();
  const alice = enter();
  const bob = enter();
  answer(alice);
  assert.equal(matchOf(ghost), undefined);
  assert.ok(matchOf(alice));
  assert.equal(matchOf(alice)?.roomId, matchOf(bob)?.roomId);
});

test('matched players are not matched again', () => {
  const { enter, answer } = createQueue();
  const alice = enter();
  enter();
  answer(alice);
  const { roomId } = matchOf(alice)!;

  // The close handshake of the first two may still be under way.
  const carol = enter();
  assert.equal(checks(alice), 1);
  answer(alice);
  assert.equal(matchOf(alice)?.roomId, roomId);
  assert.equal(matchOf(carol), undefined);
});

test('three players at once make one pair and one who keeps waiting', () => {
  const { enter, answer } = createQueue();
  const players = [enter(), enter(), enter()];
  for (const player of players) answer(player);
  assert.equal(players.filter(matchOf).length, 2);

  const fourth = enter();
  const left = players.find((player) => !matchOf(player))!;
  answer(left);
  assert.equal(matchOf(left)?.roomId, matchOf(fourth)?.roomId);
});

test('a player who cancelled is not matched', () => {
  const { enter, answer, leave } = createQueue();
  const alice = enter();
  leave(alice);
  const bob = enter();
  assert.equal(checks(alice), 0);
  answer(alice);
  assert.equal(matchOf(bob), undefined);
});

test('a late answer asks the others again instead of leaving two people waiting', (t) => {
  const tick = freezeTime(t);
  const { enter, answer } = createQueue();
  const alice = enter();
  const bob = enter();
  // A suspended phone answers when its page comes back. Bob may be gone by then.
  tick(60_000);
  answer(alice);
  assert.equal(matchOf(alice), undefined);
  assert.equal(checks(bob), 1);
  answer(bob);
  assert.equal(matchOf(alice)?.roomId, matchOf(bob)?.roomId);
});

test('only an answer to a check counts', () => {
  const { enter, say, answer } = createQueue();
  const alice = enter();
  // Nobody has asked, so this must not make the queue ask everybody else.
  answer(alice);
  const bob = enter();
  answer(bob);
  assert.equal(checks(alice), 1);
  for (const message of ['', 'nonsense', '{"type":"join-room"}', JSON.stringify({ type: 'match-ready', pad: 'x'.repeat(100_000) })]) {
    say(alice, message);
  }
  assert.equal(matchOf(alice), undefined);
  answer(alice);
  assert.ok(matchOf(alice));
});

test('the queue survives hibernation', () => {
  const { enter, state } = createQueue();
  const alice = enter();
  const bob = enter();
  const woken = createQueue(state);
  woken.answer(alice);
  assert.equal(matchOf(alice)?.roomId, matchOf(bob)?.roomId);
  assert.ok(matchOf(alice));
  assert.deepEqual({ ...state.autoResponse }, { request: 'ping', response: 'pong' });
});

test('unresponsive sockets cannot pile up', (t) => {
  const tick = freezeTime(t);
  const { enter } = createQueue();
  const players = Array.from({ length: MAX_WAITING + 1 }, () => {
    tick(1);
    return enter();
  });
  assert.deepEqual(players.map((player) => !!player.server.closed), players.map((_, index) => index === 0));
});

test('the queue only accepts websockets', async () => {
  const { queue } = createQueue();
  assert.equal((await queue.fetch(new Request('https://example.test/ws/match:5+3'))).status, 426);
});

test('the log tells who came, how long they waited and how it ended', (t) => {
  const tick = freezeTime(t);
  const events = captureEvents(t);
  const { enter, answer, leave } = createQueue();
  const timeControl = '5+3';
  const alice = enter();
  tick(4_000);
  const bob = enter();
  tick(1_000);
  // Answering a check must not restart the measured wait.
  answer(alice);
  assert.deepEqual(events.splice(0), [
    { event: 'queue-entered', timeControl, waiting: 0 },
    { event: 'queue-entered', timeControl, waiting: 1 },
    { event: 'queue-matched', timeControl, waitedMs: 5_000 },
    { event: 'queue-matched', timeControl, waitedMs: 1_000 },
  ]);

  // The sockets of a pair close afterwards. That is not giving up.
  leave(alice);
  leave(bob, 1006);
  assert.deepEqual(events, []);

  const [carol, dave] = [enter(), enter()];
  tick(2_000);
  events.length = 0;
  leave(carol);
  leave(dave, 1006);
  assert.deepEqual(events, [
    { event: 'queue-left', timeControl, waitedMs: 2_000, reason: 'cancelled' },
    { event: 'queue-left', timeControl, waitedMs: 2_000, reason: 'dropped' },
  ]);
});

test('a socket that makes room for others is logged once', (t) => {
  const tick = freezeTime(t);
  const { enter, leave } = createQueue();
  const events = captureEvents(t);
  const oldest = enter();
  for (let index = 0; index < MAX_WAITING; index += 1) {
    tick(1);
    enter();
  }
  leave(oldest, 1006);
  assert.deepEqual(events.filter(({ event }) => event === 'queue-left'),
    [{ event: 'queue-left', timeControl: '5+3', waitedMs: MAX_WAITING, reason: 'queue-full' }]);
});

test('the way through the queue is counted', async () => {
  const { enter, answer, leave, counted } = createQueue();
  const alice = enter();
  const bob = enter();
  answer(alice);
  leave(alice);
  leave(bob);
  leave(enter());
  leave(enter(), 1006);
  await flushAsyncWork();
  assert.deepEqual(counted, [
    'match/entered', 'match/entered', 'match/matched', 'match/matched',
    'match/entered', 'match/cancelled', 'match/entered', 'match/dropped',
  ]);
});

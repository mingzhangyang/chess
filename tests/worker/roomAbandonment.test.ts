import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { CLAIM_WAIT_MS, ROOM_CLOSE_CODES, type GameEnd } from '../../shared/realtimeProtocol';
import { captureEvents } from './logCapture';
import { closeSocket, createRoom, findLastMessage, joinRoom, sendTo, type TestSession } from './roomHarness';

const WHITE = { resumeToken: 'a'.repeat(20), supportsAbandonment: true };
const BLACK = { resumeToken: 'b'.repeat(20), supportsAbandonment: true };

async function openMatch(t: { mock: { timers: any } }, moves: string[] = ['e4', 'e5'], options: Record<string, unknown> = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const { room, state } = await createRoom();
  const white = await joinRoom(room, 'Alice', { ...WHITE, ...options });
  const black = await joinRoom(room, 'Bob', { ...BLACK, ...options });
  const game = new Chess();
  for (const san of moves) {
    const mover = game.turn() === 'w' ? white : black;
    game.move(san);
    await sendTo(room, mover, 'chess-move', { requestId: `move-${game.history().length}`, fen: game.fen() });
  }
  return { room, state, white, black, wait: (ms: number) => t.mock.timers.tick(ms) };
}

const roomState = (session: TestSession) => findLastMessage(session.client.incoming, 'room-state')!.payload as {
  claimInMs?: number; result?: GameEnd;
};
const lastError = (session: TestSession) =>
  (findLastMessage(session.client.incoming, 'error')?.payload as { code: string } | undefined)?.code;
const WHITE_WINS: GameEnd = { winner: 'w', reason: 'abandonment' };

test('a dropped opponent has time to return before the win can be claimed', async (t) => {
  const { room, white, black, wait } = await openMatch(t);
  assert.equal(roomState(white).claimInMs, undefined);
  await closeSocket(room, black);
  assert.equal(roomState(white).claimInMs, CLAIM_WAIT_MS);

  wait(CLAIM_WAIT_MS - 1);
  await sendTo(room, white, 'claim-win');
  assert.equal(lastError(white), 'cannot-claim-win');
  assert.equal(roomState(white).result, undefined);

  wait(1);
  await sendTo(room, white, 'claim-win');
  assert.deepEqual(roomState(white).result, WHITE_WINS);
  assert.equal(roomState(white).claimInMs, undefined);

  const returned = await joinRoom(room, 'Bob', BLACK);
  assert.deepEqual(roomState(returned).result, WHITE_WINS);
});

test('nothing happens by itself when the wait is over, and an opponent who returns plays on', async (t) => {
  const { room, white, black, wait } = await openMatch(t);
  await closeSocket(room, black);
  wait(CLAIM_WAIT_MS * 10);
  await room.alarm();
  assert.equal(roomState(white).result, undefined);

  await joinRoom(room, 'Bob', BLACK);
  assert.equal(roomState(white).claimInMs, undefined);
  await sendTo(room, white, 'claim-win');
  assert.equal(lastError(white), 'cannot-claim-win');
});

test('an opponent who chose to leave gives up the wait', async (t) => {
  const { room, white, black } = await openMatch(t);
  await closeSocket(room, black, ROOM_CLOSE_CODES.leave);
  assert.equal(roomState(white).claimInMs, 0);
  await sendTo(room, white, 'claim-win');
  assert.deepEqual(roomState(white).result, WHITE_WINS);
});

test('only someone who has waited in the room can claim', async (t) => {
  for (const code of [1006, ROOM_CLOSE_CODES.leave]) {
    const { room, white, black, wait } = await openMatch(t);
    await closeSocket(room, white);
    await closeSocket(room, black, code);
    wait(CLAIM_WAIT_MS * 10);
    // The first one back must not win at once.
    const first = await joinRoom(room, 'Alice', WHITE);
    assert.equal(roomState(first).claimInMs, CLAIM_WAIT_MS);
    wait(CLAIM_WAIT_MS);
    await sendTo(room, first, 'claim-win');
    assert.deepEqual(roomState(first).result, WHITE_WINS);
    t.mock.timers.reset();
  }
});

test('there is nothing to claim before both have moved or without an opponent', async (t) => {
  const { room, white, black, wait } = await openMatch(t, ['e4']);
  await closeSocket(room, black, ROOM_CLOSE_CODES.leave);
  wait(CLAIM_WAIT_MS);
  assert.equal(roomState(white).claimInMs, undefined);
  await sendTo(room, white, 'claim-win');
  assert.equal(lastError(white), 'cannot-claim-win');
});

test('a finished game stays as it ended', async (t) => {
  const { room, white, black, wait } = await openMatch(t);
  await sendTo(room, white, 'resign');
  await closeSocket(room, black);
  wait(CLAIM_WAIT_MS);
  assert.equal(roomState(white).claimInMs, undefined);
  await sendTo(room, white, 'claim-win');
  assert.deepEqual(roomState(white).result, { winner: 'b', reason: 'resignation' });
});

test('spectators cannot claim, and one who takes the seat plays on', async (t) => {
  const { room, white, black, wait } = await openMatch(t);
  const viewer = await joinRoom(room, 'Carol', { resumeToken: 'c'.repeat(20) });
  await closeSocket(room, black);
  assert.equal(roomState(viewer).claimInMs, undefined);
  await sendTo(room, viewer, 'claim-win');
  assert.equal(lastError(viewer), 'cannot-claim-win');

  wait(CLAIM_WAIT_MS);
  await room.alarm();
  assert.equal(roomState(white).claimInMs, undefined);
  await sendTo(room, white, 'claim-win');
  assert.equal(lastError(white), 'cannot-claim-win');
});

test('the wait survives hibernation, and a deploy starts it for whoever is missing', async (t) => {
  const { room, state, white, black, wait } = await openMatch(t);
  await closeSocket(room, black);
  wait(CLAIM_WAIT_MS);
  const { room: woken } = await createRoom(state);
  await sendTo(woken, white, 'claim-win');
  assert.deepEqual(roomState(white).result, WHITE_WINS);
  t.mock.timers.reset();

  const other = await openMatch(t);
  other.state.loseSockets();
  other.wait(CLAIM_WAIT_MS * 10);
  const { room: redeployed } = await createRoom(other.state);
  const back = await joinRoom(redeployed, 'Alice', WHITE);
  assert.equal(roomState(back).claimInMs, CLAIM_WAIT_MS);
});

test('in a timed game the clock counts first', async (t) => {
  const { room, white, black, wait } = await openMatch(t, ['e4', 'e5', 'Nf3'], { timeControl: { initialMs: 60_000, incrementMs: 0 } });
  await closeSocket(room, black);
  wait(CLAIM_WAIT_MS);
  await sendTo(room, white, 'claim-win');
  assert.deepEqual(roomState(white).result, { winner: 'w', reason: 'timeout' });
});

test('a page from before this ending existed gets one it can show', async (t) => {
  const { room, white, black } = await openMatch(t);
  await closeSocket(room, black, ROOM_CLOSE_CODES.leave);
  await sendTo(room, white, 'claim-win');
  const old = await joinRoom(room, 'Bob', { ...BLACK, supportsAbandonment: undefined });
  assert.deepEqual(roomState(old).result, { winner: 'w', reason: 'resignation' });
  assert.deepEqual(roomState(white).result, WHITE_WINS);
});

test('the log tells how games between strangers go, without names or room ids', async (t) => {
  const events = captureEvents(t);
  const game = { matched: true, timeControl: 'unlimited' };
  const { room, white, black, wait } = await openMatch(t, ['e4', 'e5'], { color: 'w' });
  assert.deepEqual(events.splice(0), [{ event: 'game-started', ...game }]);

  await closeSocket(room, black);
  wait(5_000);
  const returned = await joinRoom(room, 'Bob', BLACK);
  await closeSocket(room, returned, ROOM_CLOSE_CODES.leave);
  await sendTo(room, white, 'claim-win');
  assert.deepEqual(events.splice(0), [
    { event: 'player-away', ...game, moves: 2, reason: 'dropped' },
    { event: 'player-returned', ...game, moves: 2, awayMs: 5_000 },
    { event: 'player-away', ...game, moves: 2, reason: 'left' },
    { event: 'win-claimed', ...game, moves: 2 },
  ]);

  // The game is over, so leaving means nothing.
  await closeSocket(room, white);
  assert.deepEqual(events, []);
});

test('rooms between friends are logged as such, with their time control', async (t) => {
  const events = captureEvents(t);
  await openMatch(t, ['e4', 'e5'], { timeControl: { initialMs: 300_000, incrementMs: 3_000 } });
  assert.deepEqual(events, [{ event: 'game-started', matched: false, timeControl: '5+3' }]);
});

test('whether a room was matched survives hibernation', async (t) => {
  const events = captureEvents(t);
  const { state, black } = await openMatch(t, ['e4', 'e5'], { color: 'w' });
  const { room } = await createRoom(state);
  await closeSocket(room, black);
  assert.equal(events.at(-1)?.matched, true);
});

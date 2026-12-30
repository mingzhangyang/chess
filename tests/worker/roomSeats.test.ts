import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { MAX_PENDING_CONNECTIONS, MAX_ROOM_SESSIONS, ROOM_TTL_MS } from '../../worker/src/RoomDurableObject';
import { SEAT_HOLD_MS } from '../../worker/src/SeatStore';
import { ROOM_CLOSE_CODES } from '../../shared/realtimeProtocol';
import {
  closeSocket, createRoom, findLastMessage, joinRoom, openSocket, parseMessages, seatOf, sendTo,
} from './roomHarness';

const TOKEN_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const TOKEN_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const TOKEN_C = 'cccccccc-0000-4000-8000-000000000003';

const freezeTime = (t: { mock: { timers: any } }) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  return (ms: number) => t.mock.timers.tick(ms);
};

async function openMatch() {
  const { room, state } = await createRoom();
  const white = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  const black = await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
  return { room, state, white, black };
}

test('a player who drops keeps the seat while a spectator is waiting', async (t) => {
  freezeTime(t);
  const { room, white } = await openMatch();
  const viewer = await joinRoom(room, 'Carol', { resumeToken: TOKEN_C });

  await closeSocket(room, white);
  assert.equal(seatOf(viewer), 'spectator/null');

  const returned = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  assert.equal(seatOf(returned), 'player/w');
  assert.equal(seatOf(viewer), 'spectator/null');
});

test('the seat goes to a waiting spectator once the hold runs out', async (t) => {
  const tick = freezeTime(t);
  const { room, state, white } = await openMatch();
  const viewer = await joinRoom(room, 'Carol', { resumeToken: TOKEN_C });
  await closeSocket(room, white);
  assert.equal(state.storage.alarmAt, Date.now() + SEAT_HOLD_MS);

  tick(SEAT_HOLD_MS);
  await room.alarm();
  assert.equal(seatOf(viewer), 'player/w');
  assert.ok(findLastMessage(viewer.client.incoming, 'seat-updated'));

  const late = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  assert.equal(seatOf(late), 'spectator/null');
});

test('without a rival the seat stays claimable after the hold', async (t) => {
  const tick = freezeTime(t);
  const { room, white, black } = await openMatch();
  await closeSocket(room, white);
  await closeSocket(room, black);
  tick(SEAT_HOLD_MS * 10);

  // Black returns first; colors must not flip.
  const blackAgain = await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
  const whiteAgain = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  assert.equal(seatOf(blackAgain), 'player/b');
  assert.equal(seatOf(whiteAgain), 'player/w');
});

test('reconnecting replaces a socket the server still believes is alive', async () => {
  const { room, white, black } = await openMatch();
  const returned = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });

  assert.equal(seatOf(returned), 'player/w');
  assert.deepEqual(white.server.closed, { code: ROOM_CLOSE_CODES.replaced, reason: 'replaced' });
  assert.equal(findLastMessage(black.client.incoming, 'user-left')?.payload, white.connectedId);
  const users = (findLastMessage(black.client.incoming, 'room-state')?.payload as { users: { name: string }[] }).users;
  assert.deepEqual(users.map((user) => user.name), ['Bob', 'Alice']);

  // The dead socket finally reports its close; the seat must not move.
  await closeSocket(room, white);
  const game = new Chess();
  game.move('e4');
  await sendTo(room, returned, 'chess-move', { requestId: 'm1', fen: game.fen() });
  assert.ok(findLastMessage(returned.client.incoming, 'move-accepted'));
});

test('leaving on purpose frees the seat at once', async () => {
  const { room, white } = await openMatch();
  const viewer = await joinRoom(room, 'Carol', { resumeToken: TOKEN_C });
  await closeSocket(room, white, ROOM_CLOSE_CODES.leave);
  assert.equal(seatOf(viewer), 'player/w');
});

test('seats survive a deploy that drops every socket without a close event', async () => {
  const { state } = await openMatch();
  state.loseSockets();
  const { room } = await createRoom(state);
  const stranger = await joinRoom(room, 'Carol', { resumeToken: TOKEN_C });
  const black = await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
  const white = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  assert.deepEqual([stranger, black, white].map(seatOf), ['spectator/null', 'player/b', 'player/w']);
});

test('swapped colors are the ones restored after a reconnect', async () => {
  const { room, white, black } = await openMatch();
  await sendTo(room, white, 'request-swap');
  const { requestId } = findLastMessage(black.client.incoming, 'action-requested')!.payload as { requestId: string };
  await sendTo(room, black, 'action-response', { requestId, accept: true });
  await closeSocket(room, white);
  assert.equal(seatOf(await joinRoom(room, 'Alice', { resumeToken: TOKEN_A })), 'player/b');
});

test('resume tokens never reach other clients and malformed ones are ignored', async () => {
  const { room, black } = await openMatch();
  assert.ok(black.client.incoming.every((raw) => !raw.includes(TOKEN_A) && !raw.includes(TOKEN_B)));

  const { room: other } = await createRoom();
  const first = await joinRoom(other, 'A', { resumeToken: 'short' });
  const second = await joinRoom(other, 'B', { resumeToken: 'short' });
  assert.equal(first.server.closed, null);
  assert.deepEqual([first, second].map(seatOf), ['player/w', 'player/b']);
  void room;
});

test('a socket that never joins learns nothing and stays invisible', async () => {
  const { room, white } = await openMatch();
  const lurker = openSocket(room);
  await sendTo(room, white, 'chat-message', 'hello');
  const viewer = await joinRoom(room, 'Carol');

  assert.deepEqual(parseMessages(lurker.client.incoming).map((message) => message.type), ['connected']);
  const users = (findLastMessage(viewer.client.incoming, 'room-state')?.payload as { users: unknown[] }).users;
  assert.equal(users.length, 3);
});

test('idle sockets cannot crowd out a real player', async () => {
  const { room } = await createRoom();
  const idle = Array.from({ length: MAX_PENDING_CONNECTIONS + 5 }, () => openSocket(room));
  assert.equal(idle.filter((socket) => socket.server.closed).length, 5);
  assert.equal(idle[0].server.closed?.code, ROOM_CLOSE_CODES.joinTimeout);
  assert.equal(seatOf(await joinRoom(room, 'Alice')), 'player/w');
});

test('a full room refuses strangers but lets a dropped player back in', async () => {
  const { room, white } = await openMatch();
  for (let index = 2; index < MAX_ROOM_SESSIONS; index += 1) await joinRoom(room, `Viewer ${index}`);

  const extra = await joinRoom(room, 'One too many');
  assert.deepEqual(findLastMessage(extra.client.incoming, 'error')?.payload, { code: 'room-full' });
  assert.equal(extra.server.closed?.code, ROOM_CLOSE_CODES.roomFull);

  await closeSocket(room, white);
  await joinRoom(room, 'Fills the gap');
  assert.equal(seatOf(await joinRoom(room, 'Alice', { resumeToken: TOKEN_A })), 'player/w');
});

test('heartbeats are answered without waking the room', async () => {
  const { state } = await createRoom();
  assert.deepEqual({ ...state.autoResponse }, { request: 'ping', response: 'pong' });
});

test('an abandoned room is deleted and an occupied one is kept', async (t) => {
  const tick = freezeTime(t);
  const { room, state, white, black } = await openMatch();
  const game = new Chess();
  game.move('e4');
  await sendTo(room, white, 'chess-move', { requestId: 'm1', fen: game.fen() });

  tick(ROOM_TTL_MS);
  await room.alarm();
  assert.ok(state.storage.size > 0);
  assert.equal(state.storage.alarmAt, Date.now() + ROOM_TTL_MS);

  await closeSocket(room, white);
  await closeSocket(room, black);
  tick(ROOM_TTL_MS);
  await room.alarm();
  assert.equal(state.storage.size, 0);
  assert.equal(state.storage.alarmAt, null);

  const visitor = await joinRoom(room, 'Dave');
  assert.equal(seatOf(visitor), 'player/w');
  assert.equal(visitor.roomFen, new Chess().fen());
});

test('matched players get the colors they were given, whoever arrives first', async () => {
  const { room } = await createRoom();
  const black = await joinRoom(room, 'Bob', { resumeToken: TOKEN_B, color: 'b' });
  const white = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A, color: 'w' });
  assert.deepEqual([black, white].map(seatOf), ['player/b', 'player/w']);
});

test('asking for a color never takes a seat from its owner', async () => {
  const { room, white } = await openMatch();
  await closeSocket(room, white);
  assert.equal(seatOf(await joinRoom(room, 'Carol', { resumeToken: TOKEN_C, color: 'w' })), 'spectator/null');
  // Alice returns to her own seat even if she asks for another one.
  assert.equal(seatOf(await joinRoom(room, 'Alice', { resumeToken: TOKEN_A, color: 'b' })), 'player/w');

  const { room: other } = await createRoom();
  assert.equal(seatOf(await joinRoom(other, 'Dave', { color: 'purple' })), 'player/w');
  assert.equal(seatOf(await joinRoom(other, 'Erin', { color: 'w' })), 'player/b');
});

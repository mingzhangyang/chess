import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import type { ClockSnapshot, GameEnd } from '../../shared/realtimeProtocol';
import { closeSocket, createRoom, findLastMessage, joinRoom, sendTo, type TestSession } from './roomHarness';

const FIVE_PLUS_THREE = { initialMs: 300_000, incrementMs: 3_000 };

async function openMatch(t: { mock: { timers: any } }, timeControl?: unknown) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const { room, state } = await createRoom();
  const white = await joinRoom(room, 'Alice', { resumeToken: 'a'.repeat(20), timeControl });
  const black = await joinRoom(room, 'Bob', { resumeToken: 'b'.repeat(20) });
  const game = new Chess();
  const play = async (san: string, thinkMs = 0) => {
    t.mock.timers.tick(thinkMs);
    const mover = game.turn() === 'w' ? white : black;
    game.move(san);
    await sendTo(room, mover, 'chess-move', { requestId: `move-${game.history().length}`, fen: game.fen() });
  };
  return { room, state, white, black, game, play, wait: (ms: number) => t.mock.timers.tick(ms) };
}

const roomState = (session: TestSession) => findLastMessage(session.client.incoming, 'room-state')!.payload as {
  fen: string; clock?: ClockSnapshot; result?: GameEnd;
};
const clockAfterMove = (session: TestSession) =>
  (findLastMessage(session.client.incoming, 'chess-move')!.payload as { clock?: ClockSnapshot }).clock;
const lastError = (session: TestSession) =>
  (findLastMessage(session.client.incoming, 'error')?.payload as { code: string } | undefined)?.code;

test('resigning ends the game for everyone and blocks further moves', async (t) => {
  const { room, white, black, play } = await openMatch(t);
  await play('e4');
  await sendTo(room, white, 'resign');
  assert.deepEqual(roomState(black).result, { winner: 'b', reason: 'resignation' });

  await play('e5');
  assert.equal((findLastMessage(black.client.incoming, 'move-rejected')!.payload as { code: string }).code, 'game-over');
  await sendTo(room, white, 'request-undo');
  assert.equal(lastError(white), 'cannot-undo');
});

test('only a player in a running game can resign', async (t) => {
  const { room, white, black, play } = await openMatch(t);
  const viewer = await joinRoom(room, 'Carol');
  await sendTo(room, white, 'resign');
  assert.equal(lastError(white), 'game-not-running');
  await play('e4');
  await sendTo(room, viewer, 'resign');
  assert.equal(lastError(viewer), 'spectator-cannot-request-action');
  assert.equal(roomState(black).result, undefined);
});

test('an accepted draw offer ends the game, a declined one does not', async (t) => {
  const { room, white, black, play } = await openMatch(t);
  await sendTo(room, white, 'request-draw');
  assert.equal(lastError(white), 'game-not-running');

  await play('e4');
  const respond = async (accept: boolean) => {
    const { requestId, action } = findLastMessage(black.client.incoming, 'action-requested')!.payload as
      { requestId: string; action: string };
    assert.equal(action, 'draw');
    await sendTo(room, black, 'action-response', { requestId, accept });
  };
  await sendTo(room, white, 'request-draw');
  await respond(false);
  assert.equal(roomState(white).result, undefined);
  await sendTo(room, white, 'request-draw');
  await respond(true);
  assert.deepEqual(roomState(white).result, { winner: null, reason: 'agreement' });
});

test('a draw offer outlives the offering move but not the reply', async (t) => {
  const { room, white, play } = await openMatch(t);
  await play('e4');
  await play('e5');
  await sendTo(room, white, 'request-draw');
  await play('Nf3');
  assert.equal(findLastMessage(white.client.incoming, 'action-resolved'), undefined);
  await play('Nc6');
  assert.equal((findLastMessage(white.client.incoming, 'action-resolved')!.payload as { accepted: boolean }).accepted, false);
});

/** A finished game that White lost. */
async function openFinishedMatch(t: { mock: { timers: any } }) {
  const match = await openMatch(t);
  await match.play('e4');
  await sendTo(match.room, match.white, 'resign');
  const request = () => findLastMessage(match.black.client.incoming, 'action-requested')?.payload as
    { requestId: string; action: string } | undefined;
  return { ...match, request };
}
const count = (session: TestSession, type: string) => session.client.incoming.filter((raw) => JSON.parse(String(raw)).type === type).length;

test('a rematch starts only once the opponent agrees', async (t) => {
  const { room, white, black, request } = await openFinishedMatch(t);
  await sendTo(room, white, 'request-reset');
  assert.equal(request()?.action, 'reset');
  assert.deepEqual(roomState(black).result, { winner: 'b', reason: 'resignation' });
  await sendTo(room, white, 'action-response', { requestId: request()!.requestId, accept: true });
  assert.equal(count(white, 'reset-game'), 0, 'nobody can approve their own request');

  await sendTo(room, black, 'action-response', { requestId: request()!.requestId, accept: false });
  assert.equal(count(white, 'reset-game'), 0);
  assert.deepEqual(roomState(black).result, { winner: 'b', reason: 'resignation' });

  await sendTo(room, white, 'request-reset');
  await sendTo(room, black, 'action-response', { requestId: request()!.requestId, accept: true });
  assert.equal(count(white, 'reset-game'), 1);
  assert.equal(roomState(black).result, undefined);
});

test('two players who both ask for a rematch get it', async (t) => {
  const { room, white, black } = await openFinishedMatch(t);
  await sendTo(room, white, 'request-reset');
  await sendTo(room, black, 'request-reset');
  assert.equal(count(white, 'reset-game'), 1);
  assert.equal(count(black, 'reset-game'), 1);
  assert.equal(lastError(black), undefined);
  assert.equal(roomState(white).result, undefined);
});

test('asking for a rematch again changes nothing', async (t) => {
  const { room, white, black } = await openFinishedMatch(t);
  await sendTo(room, white, 'request-reset');
  await sendTo(room, white, 'request-reset');
  assert.equal(count(black, 'action-requested'), 1);
  assert.equal(count(white, 'reset-game'), 0);
  assert.equal(lastError(white), undefined);
});

test('a player whose opponent has left can start over alone', async (t) => {
  const { room, white, black } = await openFinishedMatch(t);
  await closeSocket(room, black);
  await sendTo(room, white, 'request-reset');
  assert.equal(count(white, 'reset-game'), 1);
  assert.equal(roomState(white).result, undefined);
});

test('a result survives hibernation and a reset starts over', async (t) => {
  const { room, state, white, black, play } = await openMatch(t, FIVE_PLUS_THREE);
  await play('e4');
  await play('e5');
  await play('Nf3', 10_000);
  await sendTo(room, white, 'resign');

  const { room: restored } = await createRoom(state);
  const viewer = await joinRoom(restored, 'Carol');
  assert.deepEqual(roomState(viewer).result, { winner: 'b', reason: 'resignation' });
  await sendTo(restored, white, 'request-reset');
  await sendTo(restored, black, 'request-reset');
  assert.equal(roomState(black).result, undefined);
  assert.deepEqual(roomState(black).clock, { ...FIVE_PLUS_THREE, w: 300_000, b: 300_000, running: null });
});

test('the clock starts after both first moves and adds the increment', async (t) => {
  const { white, black, play, wait } = await openMatch(t, FIVE_PLUS_THREE);
  assert.deepEqual(roomState(black).clock, { ...FIVE_PLUS_THREE, w: 300_000, b: 300_000, running: null });
  await play('e4', 60_000);
  assert.equal(clockAfterMove(white)!.running, null);
  await play('e5', 60_000);
  assert.deepEqual(clockAfterMove(white), { ...FIVE_PLUS_THREE, w: 300_000, b: 300_000, running: 'w' });
  await play('Nf3', 10_000);
  assert.deepEqual(clockAfterMove(white), { ...FIVE_PLUS_THREE, w: 293_000, b: 300_000, running: 'b' });
  wait(20_000);
  await play('Nc6');
  assert.deepEqual(clockAfterMove(black), { ...FIVE_PLUS_THREE, w: 293_000, b: 283_000, running: 'w' });
});

test('running out of time loses, even while disconnected and after hibernation', async (t) => {
  const { room, state, white, black, play, wait } = await openMatch(t, FIVE_PLUS_THREE);
  await play('e4');
  await play('e5');
  assert.equal(state.storage.alarmAt, Date.now() + 300_000);
  await closeSocket(room, white);
  const { room: restored } = await createRoom(state);
  wait(300_000);
  await restored.alarm();
  assert.deepEqual(roomState(black).result, { winner: 'b', reason: 'timeout' });
  assert.deepEqual(roomState(black).clock, { ...FIVE_PLUS_THREE, w: 0, b: 300_000, running: null });
});

test('a move that arrives after the flag fell is too late', async (t) => {
  const { white, black, play } = await openMatch(t, FIVE_PLUS_THREE);
  await play('e4');
  await play('e5');
  await play('Nf3', 300_001);
  assert.equal((findLastMessage(white.client.incoming, 'move-rejected')!.payload as { code: string }).code, 'game-over');
  assert.deepEqual(roomState(black).result, { winner: 'b', reason: 'timeout' });
});

test('running out of time against a bare king is a draw', async (t) => {
  const { room, state, black, play, wait } = await openMatch(t, FIVE_PLUS_THREE);
  await play('e4');
  await play('e5');
  const stored = await state.storage.get<Record<string, unknown>>('room-state');
  const fen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 40';
  await state.storage.put('room-state', { ...stored, fen, fenHistory: [fen, fen, fen] });
  const { room: restored } = await createRoom(state);
  wait(300_000);
  await restored.alarm();
  assert.deepEqual(roomState(black).result, { winner: null, reason: 'timeout' });
  void room;
});

test('checkmate and accepted undos handle the clock', async (t) => {
  const { room, white, black, play, wait } = await openMatch(t, FIVE_PLUS_THREE);
  await play('f3');
  await play('e5');
  await play('g4', 5_000);
  await sendTo(room, white, 'request-undo');
  const { requestId } = findLastMessage(black.client.incoming, 'action-requested')!.payload as { requestId: string };
  wait(4_000);
  await sendTo(room, black, 'action-response', { requestId, accept: true });
  // Black's thinking time while answering stays charged; White is to move again.
  assert.deepEqual(roomState(white).clock, { ...FIVE_PLUS_THREE, w: 298_000, b: 296_000, running: 'w' });

  await sendTo(room, white, 'chess-move', { requestId: 'again', fen: new Chess(roomState(white).fen).move('g4').after });
  const mate = new Chess(findLastMessage(white.client.incoming, 'move-accepted')!.payload!['fen' as never]);
  mate.move('Qh4#');
  await sendTo(room, black, 'chess-move', { requestId: 'mate', fen: mate.fen() });
  assert.equal(clockAfterMove(white)!.running, null);
});

test('only the creator of an untouched room chooses the time control', async (t) => {
  const { room, black } = await openMatch(t);
  assert.equal(roomState(black).clock, undefined);
  await joinRoom(room, 'Late', { timeControl: FIVE_PLUS_THREE });
  assert.equal(roomState(black).clock, undefined);

  for (const timeControl of [{ initialMs: 1, incrementMs: 0 }, { initialMs: 60_000.5, incrementMs: 0 },
    { initialMs: 1e12, incrementMs: 0 }, { initialMs: 60_000, incrementMs: -1 }, 'fast']) {
    const { room: other } = await createRoom();
    assert.equal(roomState(await joinRoom(other, 'A', { timeControl })).clock, undefined);
  }
});

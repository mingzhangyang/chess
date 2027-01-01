import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { ROOM_CLOSE_CODES } from '../../shared/realtimeProtocol';
import type { RoomDurableObject } from '../../worker/src/RoomDurableObject';
import {
  MockDurableObjectState, agentCall, closeSocket, createRoom, findLastMessage, joinRoom, parseMessages, sendTo, type TestSession,
} from './roomHarness';
import { recordUsage } from './usageHarness';

const ALICE = { resumeToken: 'a'.repeat(20), supportsAbandonment: true };
const BOB = { resumeToken: 'b'.repeat(20), supportsAbandonment: true };
const FOOLS_MATE = ['f3', 'e5', 'g4', 'Qh4#'];
/** Ten moves by each side. */
const KNIGHT_TOUR = ['Nf3', 'Nf6', 'Nc3', 'Nc6', 'e4', 'e5', 'd3', 'd6', 'Be2', 'Be7', 'O-O', 'O-O', 'Be3', 'Be6', 'h3', 'h6', 'a3', 'a6', 'b3', 'b6'];

async function countedRoom(state = new MockDurableObjectState(), usage = recordUsage()) {
  const { room } = await createRoom(state, usage.env as never);
  return { room, state, usage, counted: usage.counted };
}

const fenOf = (player: TestSession) => (parseMessages(player.client.incoming)
  .filter(({ type }) => type === 'room-state' || type === 'chess-move').at(-1)!.payload as { fen: string }).fen;

async function move(room: RoomDurableObject, player: TestSession, san: string) {
  const game = new Chess(fenOf(player));
  game.move(san);
  await sendTo(room, player, 'chess-move', { requestId: crypto.randomUUID(), fen: game.fen() });
}

async function friends(options: Record<string, unknown> = {}) {
  const counting = await countedRoom();
  const white = await joinRoom(counting.room, 'Alice', { ...ALICE, ...options });
  const black = await joinRoom(counting.room, 'Bob', { ...BOB, ...options });
  return {
    ...counting,
    white,
    black,
    play: async (moves: string[]) => {
      for (const san of moves) await move(counting.room, fenOf(white).split(' ')[1] === 'w' ? white : black, san);
    },
  };
}

async function accept(room: RoomDurableObject, asker: TestSession, other: TestSession, request: string) {
  await sendTo(room, asker, request);
  const { requestId } = findLastMessage(other.client.incoming, 'action-requested')!.payload as { requestId: string };
  await sendTo(room, other, 'action-response', { requestId, accept: true });
}

test('a game between friends counts once when it starts and once when it ends', async () => {
  const { room, white, black, play, counted } = await friends();
  await play(['f3']);
  assert.deepEqual(counted, []);
  await play(['e5']);
  assert.deepEqual(counted, ['game-started/friends']);

  // Taking back the first moves does not begin another game.
  await accept(room, white, black, 'request-undo');
  await play(['e5', 'g4', 'Qh4#']);
  assert.deepEqual(counted, ['game-started/friends', 'game-finished/friends']);

  await accept(room, white, black, 'request-reset');
  await play(FOOLS_MATE);
  assert.deepEqual(counted.slice(2), ['game-started/friends', 'game-finished/friends']);
});

test('resigning and agreeing on a draw finish a game too', async () => {
  const resigned = await friends();
  await resigned.play(['e4', 'e5']);
  await sendTo(resigned.room, resigned.white, 'resign');
  assert.deepEqual(resigned.counted, ['game-started/friends', 'game-finished/friends']);

  const drawn = await friends();
  await drawn.play(['e4', 'e5']);
  await accept(drawn.room, drawn.white, drawn.black, 'request-draw');
  assert.deepEqual(drawn.counted, ['game-started/friends', 'game-finished/friends']);

  // Nobody replied, so it never became a game.
  const unanswered = await friends();
  await unanswered.play(['e4']);
  await sendTo(unanswered.room, unanswered.black, 'resign');
  assert.deepEqual(unanswered.counted, []);
});

test('a random game that the opponent walks out of was not finished', async () => {
  const { room, white, black, play, counted } = await friends({ color: 'w' });
  await play(['e4', 'e5']);
  await closeSocket(room, black);
  const returned = await joinRoom(room, 'Bob', BOB);
  await closeSocket(room, returned, ROOM_CLOSE_CODES.leave);
  await sendTo(room, white, 'claim-win');
  await closeSocket(room, white);
  assert.deepEqual(counted, ['game-started/random', 'connection/dropped', 'connection/returned', 'connection/left']);
});

test('the way of an agent is counted step by step, each step once', async () => {
  const { room, counted } = await countedRoom();
  const host = await joinRoom(room, 'Alice', ALICE);
  await sendTo(room, host, 'create-agent-invite');
  await sendTo(room, host, 'create-agent-invite', { role: 'coach' });
  assert.deepEqual(counted, ['agent/invited']);

  const { secret } = findLastMessage(host.client.incoming, 'agent-invite')!.payload as { secret: string };
  await agentCall(room, { op: 'join', secret });
  await agentCall(room, { op: 'join', secret });
  assert.deepEqual(counted, ['agent/invited', 'agent/joined']);

  for (const [index, san] of KNIGHT_TOUR.entries()) {
    if (index % 2 === 0) await move(room, host, san);
    else await agentCall(room, { op: 'move', secret, move: san });
  }
  assert.deepEqual(counted.slice(2), ['game-started/agent-coach', 'agent/ten-moves']);
  await agentCall(room, { op: 'resign', secret });
  assert.deepEqual(counted.slice(4), ['game-finished/agent-coach']);

  // The rematch takes a new invite.
  await sendTo(room, host, 'request-reset');
  await sendTo(room, host, 'create-agent-invite');
  assert.deepEqual(counted.slice(5), ['agent/invited']);
});

test('two agents count as joined once both are there, and a stopped game as not finished', async () => {
  const { room, counted } = await countedRoom();
  const host = await joinRoom(room, 'Alice', ALICE);
  await sendTo(room, host, 'create-agent-invite');
  await sendTo(room, host, 'create-agent-invite', { role: 'exhibition' });
  const secrets = () => parseMessages(host.client.incoming).filter(({ type }) => type === 'agent-invite').slice(-2)
    .map(({ payload }) => (payload as { secret: string }).secret);
  const [w, b] = secrets();
  await agentCall(room, { op: 'join', secret: w });
  assert.deepEqual(counted, ['agent/invited']);
  await agentCall(room, { op: 'join', secret: b });
  await agentCall(room, { op: 'move', secret: w, move: 'e4' });
  await agentCall(room, { op: 'move', secret: b, move: 'e5' });
  await sendTo(room, host, 'stop-game');
  assert.deepEqual(counted, ['agent/invited', 'agent/joined', 'game-started/agent-watch']);

  await sendTo(room, host, 'request-reset');
  assert.deepEqual(counted.slice(3), ['agent/invited']);
});

test('what has been counted survives hibernation', async () => {
  const { state, white, play, usage } = await friends();
  await play(['e4', 'e5']);
  const { room } = await countedRoom(state, usage);
  await move(room, white, 'Nf3');
  assert.deepEqual(usage.counted, ['game-started/friends']);
});

test('a video call counts once, when it is answered', async () => {
  const { room, white, black, counted } = await friends();
  const answer = { targetId: white.connectedId, answer: { type: 'answer', sdp: 'v=0' } };
  await sendTo(room, white, 'offer', { targetId: black.connectedId, offer: { type: 'offer', sdp: 'v=0' } });
  assert.deepEqual(counted, []);
  await sendTo(room, black, 'answer', answer);
  await sendTo(room, black, 'answer', answer);
  assert.deepEqual(counted, ['feature/video-call']);
});

test('a game goes on when counting fails', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  for (const broken of [recordUsage(() => { throw new Error('down'); }).env, { USAGE: undefined }]) {
    log.mock.resetCalls();
    const { room } = await createRoom(undefined, broken as never);
    const white = await joinRoom(room, 'Alice', ALICE);
    const black = await joinRoom(room, 'Bob', BOB);
    await move(room, white, 'e4');
    await move(room, black, 'e5');
    await move(room, white, 'Nf3');
    assert.match(fenOf(black), /^rnbqkbnr\/pppp1ppp\/8\/4p3\/4P3\/5N2\//);
    assert.deepEqual(log.mock.calls.map((call) => JSON.parse(call.arguments[0]).event), ['usage-count-failed']);
  }
});

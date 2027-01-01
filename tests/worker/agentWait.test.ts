// What an agent and the people in the room see of wait_for_turn. Nothing here depends on
// where the call waits, so these tests hold for any way of doing it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { AGENT_QUIET_MS } from '../../worker/src/AgentSeat';
import { AGENT_WAIT_MS } from '../../worker/src/agentRoom';
import type { RoomDurableObject } from '../../worker/src/RoomDurableObject';
import { agentCall, closeSocket, createRoom, findLastMessage, flushAsyncWork, joinRoom, parseMessages, sendTo, type TestSession } from './roomHarness';

const TOKEN = 'aaaaaaaa-0000-4000-8000-000000000001';

type Answer = Awaited<ReturnType<typeof agentCall>>;

const mockTime = (t: { mock: { timers: any } }) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  return async (ms: number) => {
    t.mock.timers.tick(ms);
    await flushAsyncWork();
  };
};

async function seatedAgent(role = 'opponent') {
  const { room, state } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN, supportsAbandonment: true });
  await sendTo(room, host, 'create-agent-invite', { role });
  const invites = parseMessages(host.client.incoming).filter(({ type }) => type === 'agent-invite')
    .map(({ payload }) => payload as { secret: string; color: string });
  for (const { secret } of invites) {
    await agentCall(room, { op: 'join', secret, name: 'Claude' });
  }
  return { room, state, host, secret: invites.at(-1)!.secret, white: invites[0].secret };
}

/** Starts a wait and keeps what it was answered, once it is. */
async function startWait(room: RoomDurableObject, secret: string) {
  const wait: { answer?: Answer } = {};
  void agentCall(room, { op: 'wait', secret }).then((answer) => { wait.answer = answer; });
  await flushAsyncWork();
  return wait;
}

const isWaiting = (wait: { answer?: Answer }) => wait.answer === undefined;

async function play(room: RoomDurableObject, player: TestSession, san: string) {
  const latest = parseMessages(player.client.incoming)
    .filter(({ type }) => type === 'room-state' || type === 'chess-move').at(-1)?.payload as { fen: string };
  const game = new Chess(latest.fen);
  game.move(san);
  await sendTo(room, player, 'chess-move', { requestId: crypto.randomUUID(), fen: game.fen() });
}

test('without news the wait ends after 25 seconds with the game as it is then', async (t) => {
  const tick = mockTime(t);
  const { room, state, secret } = await seatedAgent();
  const wait = await startWait(room, secret);
  await tick(AGENT_WAIT_MS - 1);
  assert.ok(isWaiting(wait));
  await tick(1);
  assert.equal(wait.answer?.error, undefined);
  assert.equal(wait.answer?.state?.status, 'opponent_turn');
  assert.deepEqual(wait.answer?.state, (await agentCall(room, { op: 'state', secret })).state);
  // The agent counts as heard from when its wait ends, not when it began.
  assert.equal(state.storage.alarmAt, Date.now() + AGENT_QUIET_MS);
});

test('the wait ends at once when there is something to do or to know', async (t) => {
  mockTime(t);
  const cases: [string, (game: Awaited<ReturnType<typeof seatedAgent>>) => Promise<unknown>, Record<string, unknown>][] = [
    ['its turn', ({ room, host }) => play(room, host, 'e4'), { status: 'your_turn', last_move: 'e4' }],
    ['a message', ({ room, host }) => sendTo(room, host, 'chat-message', 'Hi'), { status: 'opponent_turn', messages_for_you: ['Hi'] }],
    ['the end', async ({ room, host, secret }) => {
      await play(room, host, 'e4');
      await agentCall(room, { op: 'move', secret, move: 'e5' });
      await sendTo(room, host, 'resign');
    }, { status: 'game_over' }],
    ['the other color', ({ room, host }) => sendTo(room, host, 'request-swap'), { status: 'your_turn', your_color: 'white' }],
  ];
  for (const [label, happens, expected] of cases) {
    // Before the call ...
    const before = await seatedAgent();
    await happens(before);
    const wait = await startWait(before.room, before.secret);
    assert.ok(wait.answer, `${label}: before`);
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(wait.answer.state?.[key], value, label);

    // ... while it waits ...
    const during = await seatedAgent();
    const waiting = await startWait(during.room, during.secret);
    assert.ok(isWaiting(waiting), label);
    await happens(during);
    assert.ok(waiting.answer, `${label}: during`);
    if (label !== 'the end') {
      for (const [key, value] of Object.entries(expected)) assert.deepEqual(waiting.answer.state?.[key], value, label);
    }
  }
});

test('a message that arrives together with the call is not missed', async (t) => {
  mockTime(t);
  for (const messageFirst of [true, false]) {
    const { room, host, secret } = await seatedAgent();
    const send = () => room.webSocketMessage(host.server as unknown as WebSocket, JSON.stringify({ type: 'chat-message', payload: 'Hi' }));
    if (messageFirst) send();
    const waiting = agentCall(room, { op: 'wait', secret });
    if (!messageFirst) send();
    await flushAsyncWork();
    const answer = await Promise.race([waiting, Promise.resolve(null)]);
    assert.deepEqual(answer?.state?.messages_for_you, ['Hi'], String(messageFirst));
  }
});

test('calls that are refused do not wait', async (t) => {
  mockTime(t);
  const { room, secret } = await seatedAgent();
  assert.deepEqual((await startWait(room, 'B'.repeat(32))).answer, { error: 'invalid-code' });
  for (let i = 0; i < 59; i += 1) await agentCall(room, { op: 'state', secret });
  assert.deepEqual((await startWait(room, secret)).answer, { error: 'rate-limited' });

  const { room: other } = await createRoom();
  const alice = await joinRoom(other, 'Alice', { resumeToken: TOKEN });
  await sendTo(other, alice, 'create-agent-invite');
  const invite = findLastMessage(alice.client.incoming, 'agent-invite')?.payload as { secret: string };
  assert.deepEqual((await startWait(other, invite.secret)).answer, { error: 'not-joined' });
});

test('a wait counts as one call, however often something happens in the room', async (t) => {
  mockTime(t);
  const { room, host, secret } = await seatedAgent();
  await play(room, host, 'e4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  const wait = await startWait(room, secret);
  for (let i = 0; i < 35; i += 1) {
    await closeSocket(room, await joinRoom(room, `Guest ${i}`));
  }
  assert.ok(isWaiting(wait), 'people coming and going is no news');
  for (let i = 0; i < 57; i += 1) assert.equal((await agentCall(room, { op: 'state', secret })).error, undefined, String(i));
  assert.equal((await agentCall(room, { op: 'state', secret })).error, 'rate-limited');
  await play(room, host, 'Nf3');
  assert.equal(wait.answer?.state?.status, 'your_turn', 'the limit does not end a wait that has begun');
});

test('of two waits with one code, a move ends both and a message one', async (t) => {
  const tick = mockTime(t);
  const { room, host, secret } = await seatedAgent();
  const waits = [await startWait(room, secret), await startWait(room, secret)];
  await sendTo(room, host, 'chat-message', 'Hi');
  assert.deepEqual(waits.map(({ answer }) => answer?.state?.messages_for_you), [['Hi'], undefined]);
  assert.ok(isWaiting(waits[1]));

  waits.push(await startWait(room, secret));
  await play(room, host, 'e4');
  assert.deepEqual(waits.map(({ answer }) => answer?.state?.status), ['opponent_turn', 'your_turn', 'your_turn']);
  await tick(AGENT_WAIT_MS);
});

test('each wait has its own 25 seconds', async (t) => {
  const tick = mockTime(t);
  const { room, secret } = await seatedAgent();
  const first = await startWait(room, secret);
  await tick(10_000);
  const second = await startWait(room, secret);
  await tick(AGENT_WAIT_MS - 10_000);
  assert.ok(first.answer);
  assert.ok(isWaiting(second));
  await tick(10_000);
  assert.ok(second.answer);
});

test('a take-back on the player\'s turn does not end the wait, which then tells of it', async (t) => {
  const tick = mockTime(t);
  const { room, host, secret } = await seatedAgent();
  await play(room, host, 'e4');
  await agentCall(room, { op: 'move', secret, move: 'e5' });
  const wait = await startWait(room, secret);
  await sendTo(room, host, 'request-undo');
  assert.ok(isWaiting(wait));
  await tick(AGENT_WAIT_MS);
  assert.equal(wait.answer?.state?.moves_taken_back, true);
  assert.equal(wait.answer?.state?.moves, '');
});

test('in an exhibition each agent waits for the other one', async (t) => {
  const tick = mockTime(t);
  const { room, host, secret: black, white } = await seatedAgent('exhibition');
  const wait = await startWait(room, black);
  await agentCall(room, { op: 'move', secret: white, move: 'e4' });
  await flushAsyncWork();
  assert.equal(wait.answer?.state?.status, 'your_turn');
  const whiteWaits = await startWait(room, white);
  await agentCall(room, { op: 'move', secret: black, move: 'e5' });
  await flushAsyncWork();
  assert.equal(whiteWaits.answer?.state?.last_move, 'e5');

  const blackWaits = await startWait(room, black);
  await sendTo(room, host, 'stop-game');
  assert.deepEqual(blackWaits.answer?.state?.result, { winner: null, reason: 'stopped', you: null });
  await tick(0);
});

test('people in the room notice nothing of a wait', async (t) => {
  const tick = mockTime(t);
  const { room, host, secret } = await seatedAgent();
  const before = host.client.incoming.length;
  for (let i = 0; i < 20; i += 1) void agentCall(room, { op: 'wait', secret });
  await flushAsyncWork();
  await tick(AGENT_WAIT_MS);
  assert.equal(host.client.incoming.length, before);
  const users = (roomState: TestSession) => (findLastMessage(roomState.client.incoming, 'room-state')?.payload as { users: unknown[] }).users;
  for (let i = 0; i < 20; i += 1) void agentCall(room, { op: 'wait', secret });
  await flushAsyncWork();
  assert.equal(users(await joinRoom(room, 'Guest')).length, 3, 'two people and the agent');
  await tick(AGENT_WAIT_MS);
});

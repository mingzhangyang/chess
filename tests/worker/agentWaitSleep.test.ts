// The room sleeps while the Worker waits for it on a socket.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { AGENT_REQUEST_PATH, AGENT_SECRET_HEADER, AGENT_WAIT_MS, LAST_ANSWER_MS } from '../../worker/src/agentRoom';
import type { RoomDurableObject } from '../../worker/src/RoomDurableObject';
import { agentCall, createRoom, findLastMessage, flushAsyncWork, joinRoom, sendTo, type MockDurableObjectState, type MockSocketEndpoint } from './roomHarness';

const TOKEN = 'aaaaaaaa-0000-4000-8000-000000000001';

async function seatedAgent(t: { mock: { timers: any } }) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await flushAsyncWork();
  };
  const { room, state } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN });
  await sendTo(room, host, 'create-agent-invite');
  const { secret } = findLastMessage(host.client.incoming, 'agent-invite')?.payload as { secret: string };
  await agentCall(room, { op: 'join', secret, name: 'Claude' });
  return { room, state, host, secret, tick };
}

/** The next event builds the object anew, with nothing but its storage and the attachments of its sockets. */
const sleep = async (state: MockDurableObjectState) => (await createRoom(state)).room;

async function startWait(room: RoomDurableObject, secret: string) {
  const wait: { result?: { answer?: Awaited<ReturnType<typeof agentCall>>; error?: string } } = {};
  void agentCall(room, { op: 'wait', secret }).then(
    (answer) => { wait.result = { answer }; },
    (error: Error) => { wait.result = { error: error.message }; },
  );
  await flushAsyncWork();
  return wait;
}

const waitSocketsOf = (state: MockDurableObjectState) => (state.getWebSockets() as unknown as MockSocketEndpoint[])
  .filter((ws) => JSON.stringify(ws.deserializeAttachment()).includes('waitingAgent'));

test('a room that slept answers the waiting agent when the player moves', async (t) => {
  const { room, state, host, secret } = await seatedAgent(t);
  const wait = await startWait(room, secret);
  const awake = await sleep(state);
  const game = new Chess();
  game.move('e4');
  await sendTo(awake, host, 'chess-move', { requestId: 'r1', fen: game.fen() });
  assert.equal(wait.result?.answer?.state?.status, 'your_turn');
  assert.deepEqual(waitSocketsOf(state), [], 'the wait is over');
});

test('nobody notices that the room sleeps and wakes while an agent keeps waiting', async (t) => {
  const { room, state, host, secret, tick } = await seatedAgent(t);
  const before = host.client.incoming.length;
  let current = room;
  for (let i = 0; i < 20; i += 1) {
    const wait = await startWait(current, secret);
    current = await sleep(state);
    await tick(AGENT_WAIT_MS);
    assert.equal(wait.result?.answer?.state?.status, 'opponent_turn');
    current = await sleep(state);
    await current.alarm();
  }
  assert.equal(host.client.incoming.length, before);
});

test('the sockets of waiting agents are no people, also after the room slept', async (t) => {
  const { room, state, secret, tick } = await seatedAgent(t);
  for (let i = 0; i < 20; i += 1) await startWait(room, secret);
  assert.equal(waitSocketsOf(state).length, 20);
  const guest = await joinRoom(await sleep(state), 'Guest');
  const roomState = findLastMessage(guest.client.incoming, 'room-state')?.payload as { users: unknown[] };
  assert.equal(roomState.users.length, 3);
  assert.deepEqual(waitSocketsOf(state).flatMap((ws) => ws.peer!.incoming), []);
  await tick(AGENT_WAIT_MS);
  assert.deepEqual(waitSocketsOf(state), []);
});

test('the limit on calls holds although the room slept', async (t) => {
  const { room, state, secret } = await seatedAgent(t);
  for (let i = 0; i < 59; i += 1) await agentCall(room, { op: 'state', secret });
  assert.equal((await agentCall(await sleep(state), { op: 'state', secret })).error, 'rate-limited');
});

test('a wait fails when the room restarts or does not answer, and never hangs', async (t) => {
  const { room, state, secret, tick } = await seatedAgent(t);
  const dropped = await startWait(room, secret);
  state.loseSockets();
  await flushAsyncWork();
  assert.ok(dropped.result?.error);

  const silent = await startWait(room, secret);
  room.webSocketMessage = () => undefined;
  await tick(AGENT_WAIT_MS);
  await tick(LAST_ANSWER_MS - 1);
  assert.equal(silent.result === undefined, true);
  await tick(1);
  assert.ok(silent.result?.error);
});

test('a room that fails while it looks for a waiting agent ends the wait', async (t) => {
  const { room, state, host, secret } = await seatedAgent(t);
  const wait = await startWait(room, secret);
  const put = state.storage.put.bind(state.storage);
  state.storage.put = async (key, value) => {
    if (key === 'agent-seat') throw new Error('storage');
    return put(key, value);
  };
  const game = new Chess();
  game.move('e4');
  await sendTo(room, host, 'chess-move', { requestId: 'r1', fen: game.fen() });
  assert.ok(wait.result?.error);
});

test('a message is not spent on an agent whose client has gone', async (t) => {
  const { room, state, host, secret } = await seatedAgent(t);
  await startWait(room, secret);
  const [server] = waitSocketsOf(state);
  room.webSocketClose(server as unknown as WebSocket, 1006);
  await sendTo(room, host, 'chat-message', 'Hi');
  const next = await startWait(room, secret);
  assert.deepEqual(next.result?.answer?.state?.messages_for_you, ['Hi'], 'at once');
});

test('a socket from outside is a person\'s, whatever headers it has', async (t) => {
  const { state, room, secret } = await seatedAgent(t);
  const response = await room.fetch(new Request('https://chess.example/ws/ABCDEFGHJK', {
    headers: { Upgrade: 'websocket', [AGENT_SECRET_HEADER]: secret },
  }));
  const client = response.webSocket as unknown as MockSocketEndpoint;
  assert.ok(findLastMessage(client.incoming, 'connected'));
  assert.deepEqual(waitSocketsOf(state), []);
});

test('a Worker of the previous version gets the game at once', async (t) => {
  const { room, secret } = await seatedAgent(t);
  const response = await room.fetch(new Request(`https://room${AGENT_REQUEST_PATH}`, {
    method: 'POST', body: JSON.stringify({ op: 'wait', secret }),
  }));
  assert.equal((await response.json() as { state: { status: string } }).state.status, 'opponent_turn');
});

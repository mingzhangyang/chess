import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatLog, MAX_SAVED_MESSAGES } from '../../worker/src/ChatLog';
import { ROOM_TTL_MS, type RoomDurableObject } from '../../worker/src/RoomDurableObject';
import type { RoomChatMessage } from '../../shared/realtimeProtocol';
import { closeSocket, createRoom, findLastMessage, joinRoom, parseMessages, sendTo, type MockDurableObjectState, type TestSession } from './roomHarness';

const TOKEN_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const TOKEN_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

const historyOf = (session: TestSession) =>
  (findLastMessage(session.client.incoming, 'chat-history')?.payload as { messages: RoomChatMessage[] } | undefined)?.messages;
const textsOf = (session: TestSession) => historyOf(session)?.map(({ text }) => text);

async function invite(room: RoomDurableObject, host: TestSession) {
  await sendTo(room, host, 'create-agent-invite');
  return (findLastMessage(host.client.incoming, 'agent-invite')?.payload as { secret: string }).secret;
}

async function roomWithAgent(state?: MockDurableObjectState) {
  const { room, state: stored } = await createRoom(state);
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  const secret = await invite(room, host);
  await room.handleAgentRequest({ op: 'join', secret, name: 'Claude' });
  return { room, state: stored, host, secret };
}

test('whoever comes back or comes later gets the chat of a game with an agent', async () => {
  const { room, state, host, secret } = await roomWithAgent();
  await sendTo(room, host, 'chat-message', 'Good luck!');
  await sendTo(room, host, 'chess-move', { requestId: 'r1', fen: AFTER_E4 });
  await closeSocket(room, host);
  await room.handleAgentRequest({ op: 'move', secret, move: 'e5', text: 'I want my share of the center.' });

  // Also after a deploy, when the room is read back from storage.
  const { room: reloaded } = await createRoom(state);
  const back = await joinRoom(reloaded, 'Alice', { resumeToken: TOKEN_A });
  assert.deepEqual(historyOf(back)?.map(({ senderName, text, own, agent, afterMove }) => ({ senderName, text, own, agent, afterMove })), [
    { senderName: 'Alice', text: 'Good luck!', own: true, agent: undefined, afterMove: '' },
    { senderName: 'Claude', text: 'I want my share of the center.', own: false, agent: true, afterMove: '1... e5' },
  ]);
  const watcher = await joinRoom(reloaded, 'Bob', { resumeToken: TOKEN_B });
  assert.deepEqual(historyOf(watcher)?.map(({ own }) => own), [false, false]);

  // The client puts the same message in one place, and nobody learns the secret of another's seat.
  const live = parseMessages(host.client.incoming).find(({ type }) => type === 'chat-message')?.payload as RoomChatMessage;
  assert.deepEqual(historyOf(back)?.[0], { ...live, own: true });
  assert.doesNotMatch(watcher.client.incoming.join(), new RegExp(TOKEN_A));
});

test('the chat between people is not kept, nor before an agent has come', async () => {
  const { room, state } = await createRoom();
  const host = await joinRoom(room, 'Alice', { resumeToken: TOKEN_A });
  await sendTo(room, host, 'chat-message', 'Anyone here?');
  await invite(room, host);
  await sendTo(room, host, 'chat-message', 'Still waiting');
  await sendTo(room, host, 'cancel-agent-invite');
  const friend = await joinRoom(room, 'Bob', { resumeToken: TOKEN_B });
  await sendTo(room, friend, 'chat-message', 'Just us two');

  assert.equal(await state.storage.get('chat-log'), undefined);
  await closeSocket(room, friend);
  assert.equal(historyOf(await joinRoom(room, 'Bob', { resumeToken: TOKEN_B })), undefined);
});

test('after a rematch the old chat is still there, and nothing is added until an agent comes again', async () => {
  const { room, host, secret } = await roomWithAgent();
  await sendTo(room, host, 'chess-move', { requestId: 'r1', fen: AFTER_E4 });
  await room.handleAgentRequest({ op: 'move', secret, move: 'e5', text: 'Good game.' });
  await sendTo(room, host, 'resign');
  await sendTo(room, host, 'request-reset');
  await sendTo(room, host, 'chat-message', 'Nobody keeps this');
  const next = await invite(room, host);
  await room.handleAgentRequest({ op: 'join', secret: next });
  await sendTo(room, host, 'chat-message', 'Again!');
  assert.deepEqual(textsOf(await joinRoom(room, 'Bob')), ['Good game.', 'Again!']);
});

test('the chat goes when the room does', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { room, state, host } = await roomWithAgent();
  await sendTo(room, host, 'chat-message', 'Hello');
  await closeSocket(room, host);
  t.mock.timers.tick(ROOM_TTL_MS + 1);
  await room.alarm();
  assert.equal(state.storage.size, 0);
  assert.equal(historyOf(await joinRoom(room, 'Bob')), undefined);
});

test('only the latest messages are kept', () => {
  const log = new ChatLog();
  for (let i = 0; i <= MAX_SAVED_MESSAGES; i += 1) {
    log.add({ id: `${i}`, senderId: 's', senderName: 'Alice', text: `${i}`, timestamp: i, afterMove: '' }, 'alice');
  }
  const kept = log.readBy('alice');
  assert.equal(kept.length, MAX_SAVED_MESSAGES);
  assert.equal(kept[0].text, '1');
});

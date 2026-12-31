import test from 'node:test';
import assert from 'node:assert/strict';
import type { RoomChatMessage } from '../../shared/realtimeProtocol';
import { mergeChatHistory } from '../../src/utils/chatHistory';

const line = (id: string, timestamp: number): RoomChatMessage =>
  ({ id, timestamp, senderId: 's', senderName: 'Alice', text: id, own: false, afterMove: '' });
const ids = (messages: RoomChatMessage[]) => messages.map(({ id }) => id).join('');

test('missed messages go where they belong, and those already shown stay as they are', () => {
  // The room keeps no messages from before the agent came: "a" is only here.
  const shown = [line('a', 1), line('b', 2), line('e', 5)];
  const history = [line('b', 2), line('c', 3), line('d', 3), line('e', 5), line('f', 6)];
  assert.equal(ids(mergeChatHistory(shown, history)), 'abcdef');
  assert.equal(ids(mergeChatHistory([], history)), 'bcdef');
});

test('messages the room no longer keeps stay on the page', () => {
  assert.equal(ids(mergeChatHistory([line('a', 1), line('b', 2)], [line('c', 3)])), 'abc');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { countUnread } from '../../src/utils/unreadMessages';

const line = (id: string, own = false) => ({ id, own });

test('messages from others after the last one read are unread', () => {
  const messages = [line('a'), line('b'), line('c', true), line('d')];
  assert.equal(countUnread(messages, 'a'), 2);
  assert.equal(countUnread(messages, 'd'), 0);
  assert.equal(countUnread([], null), 0);
});

test('everything is unread before the chat was opened, or once the last read message has gone', () => {
  const messages = [line('a'), line('b', true), line('c')];
  assert.equal(countUnread(messages, null), 2);
  assert.equal(countUnread(messages, 'long ago'), 2);
});

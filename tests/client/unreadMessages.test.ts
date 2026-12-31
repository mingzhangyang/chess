import test from 'node:test';
import assert from 'node:assert/strict';
import { countUnread, readLastRead, rememberLastRead } from '../../src/utils/unreadMessages';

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

test('the last message read is remembered for its room, so a reload does not make the chat new again', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
  assert.equal(readLastRead('ROOM123456', storage), null);
  rememberLastRead('ROOM123456', 'a', storage);
  assert.equal(readLastRead('ROOM123456', storage), 'a');
  assert.equal(readLastRead('ROOM654321', storage), null);

  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  rememberLastRead('ROOM123456', 'a', blocked);
  assert.equal(readLastRead('ROOM123456', blocked), null);
  assert.equal(readLastRead('ROOM123456', null), null);
});

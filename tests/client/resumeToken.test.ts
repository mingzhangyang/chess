import test from 'node:test';
import assert from 'node:assert/strict';
import { getResumeToken } from '../../src/utils/resumeToken';
import { isResumeToken } from '../../shared/realtimeProtocol';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

test('a room keeps its token across reloads and rooms do not share one', () => {
  const storage = memoryStorage();
  const token = getResumeToken('ROOM-AAAAA', storage);
  assert.ok(isResumeToken(token));
  assert.equal(getResumeToken('ROOM-AAAAA', storage), token);
  assert.notEqual(getResumeToken('ROOM-BBBBB', storage), token);
});

test('a damaged entry is replaced', () => {
  const storage = memoryStorage();
  storage.setItem('room-token:ROOM-AAAAA', '!');
  const token = getResumeToken('ROOM-AAAAA', storage);
  assert.ok(isResumeToken(token));
  assert.equal(getResumeToken('ROOM-AAAAA', storage), token);
});

test('without storage the page still gets a valid token', () => {
  const blocked = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
  };
  assert.ok(isResumeToken(getResumeToken('ROOM-AAAAA', blocked)));
  assert.ok(isResumeToken(getResumeToken('ROOM-AAAAA', null)));
});

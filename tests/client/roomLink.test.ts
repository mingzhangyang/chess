import test from 'node:test';
import assert from 'node:assert/strict';
import {
  forgetActiveRoom, readActiveRoom, rememberActiveRoom, roomIdFromUrl, withRoom,
} from '../../src/utils/roomLink';

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
};

test('an invite link keeps the language page and other parameters', () => {
  assert.equal(withRoom('https://chess.example/zh/?aiKernel=default#x', 'ABCDEFGHJK'),
    'https://chess.example/zh/?aiKernel=default&room=ABCDEFGHJK#x');
  assert.equal(withRoom('https://chess.example/zh/?aiKernel=default&room=ABCDEFGHJK', null),
    'https://chess.example/zh/?aiKernel=default');
});

test('room ids in links are normalized and bad ones ignored', () => {
  assert.equal(roomIdFromUrl('https://chess.example/?room=abcdefghjk'), 'ABCDEFGHJK');
  assert.equal(roomIdFromUrl('https://chess.example/?room=short'), null);
  assert.equal(roomIdFromUrl('https://chess.example/?room=%3Cscript%3Ealert'), null);
  assert.equal(roomIdFromUrl('https://chess.example/'), null);
});

test('a reload returns to the room this tab was in, and only to that one', () => {
  const storage = memoryStorage();
  rememberActiveRoom({ roomId: 'ABCDEFGHJK', userName: 'Alice' }, storage);
  assert.deepEqual(readActiveRoom('ABCDEFGHJK', storage), { roomId: 'ABCDEFGHJK', userName: 'Alice' });
  assert.equal(readActiveRoom('ZZZZZZZZZZ', storage), null);
  assert.equal(readActiveRoom(null, storage), null);
  forgetActiveRoom(storage);
  assert.equal(readActiveRoom('ABCDEFGHJK', storage), null);
});

test('a reload remembers that the opponent was found by matching', () => {
  const storage = memoryStorage();
  const room = { roomId: 'ABCDEFGHJK', userName: 'Alice', matchedTimeControl: '' };
  rememberActiveRoom(room, storage);
  assert.deepEqual(readActiveRoom('ABCDEFGHJK', storage), room);
});

test('damaged or blocked storage just means the lobby is shown', () => {
  const storage = memoryStorage();
  storage.setItem('active-room', '{"roomId":5}');
  assert.equal(readActiveRoom('ABCDEFGHJK', storage), null);
  storage.setItem('active-room', 'not json');
  assert.equal(readActiveRoom('ABCDEFGHJK', storage), null);
  assert.equal(readActiveRoom('ABCDEFGHJK', null), null);
});

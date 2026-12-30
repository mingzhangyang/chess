import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRoomId, isValidRoomId } from '../../shared/roomId';

test('creates a room id with the accepted format', () => {
  const roomId = createRoomId();
  assert.equal(roomId.length, 10);
  assert.match(roomId, /^[A-Z0-9_-]+$/);
});

test('validates room ids without accepting ambiguous or unsafe input', () => {
  assert.equal(isValidRoomId('AB12CD3456'), true);
  assert.equal(isValidRoomId('ab12cd3456'), true);
  assert.equal(isValidRoomId('A'), false);
  assert.equal(isValidRoomId('AB12CD345'), false);
  assert.equal(isValidRoomId('ROOM/1'), false);
  assert.equal(isValidRoomId('ROOM 1'), false);
  assert.equal(isValidRoomId('A'.repeat(33)), false);
});

test('the lobby input pattern compiles the way browsers compile it', () => {
  const lobby = readFileSync(new URL('../../src/components/Lobby.tsx', import.meta.url), 'utf8');
  const source = lobby.match(/id="roomId"[\s\S]*?pattern="([^"]+)"/)![1];
  // HTML pattern attributes use the v flag, which rejects a bare trailing hyphen.
  const pattern = new RegExp(`^(?:${source})$`, 'v');
  assert.ok(pattern.test('ab12-CD_3456'));
  assert.ok(!pattern.test('AB12CD345'));
  assert.ok(!pattern.test('ROOM/12345'));
});

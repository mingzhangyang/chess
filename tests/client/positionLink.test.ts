import test from 'node:test';
import assert from 'node:assert/strict';
import { positionFromUrl, positionLink, withPosition } from '../../src/utils/positionLink';

const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

test('a position link is readable: slashes stay, spaces become underscores', () => {
  assert.equal(
    withPosition('https://chess.example/zh/', AFTER_E4),
    'https://chess.example/zh/?fen=rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR_b_KQkq_e3_0_1',
  );
});

test('a position link round-trips and keeps other parameters', () => {
  const url = withPosition('https://chess.example/?aiKernel=default#x', AFTER_E4);
  assert.match(url, /^https:\/\/chess\.example\/\?aiKernel=default&fen=.*#x$/);
  assert.equal(positionFromUrl(url), AFTER_E4);
  assert.equal(withPosition(url, null), 'https://chess.example/?aiKernel=default#x');
});

test('links written by hand, with spaces or plus signs, also read', () => {
  assert.equal(positionFromUrl('https://chess.example/?fen=8/8/8/4k3/8/8/8/4K3%20w%20-%20-%200%201'), '8/8/8/4k3/8/8/8/4K3 w - - 0 1');
  assert.equal(positionFromUrl('https://chess.example/?fen=8/8/8/4k3/8/8/8/4K3+w+-+-+0+1'), '8/8/8/4k3/8/8/8/4K3 w - - 0 1');
});

test('anything that is not shaped like a FEN is ignored', () => {
  assert.equal(positionFromUrl('https://chess.example/'), null);
  assert.equal(positionFromUrl('https://chess.example/?fen='), null);
  assert.equal(positionFromUrl('https://chess.example/?fen=%3Cscript%3E'), null);
  assert.equal(positionFromUrl(`https://chess.example/?fen=${'8/'.repeat(60)}`), null);
});

test('the shared link carries only the page and the position, not the room', () => {
  assert.equal(
    positionLink('https://chess.example/fr/?room=ABCDEFGHJK&aiKernel=default#x', AFTER_E4),
    'https://chess.example/fr/?fen=rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR_b_KQkq_e3_0_1',
  );
});

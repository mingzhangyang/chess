import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Chess } from 'chess.js';
import { findCapture } from '../../src/utils/capture';
import { boardMotionOptions } from '../../src/utils/moveHighlights';

function play(fen: string | undefined, ...sans: string[]) {
  const game = new Chess(fen);
  for (const san of sans.slice(0, -1)) game.move(san);
  const before = game.fen();
  game.move(sans.at(-1)!);
  return { before, after: game.fen() };
}

test('a capture tells which piece was taken, where and from where', () => {
  const { before, after } = play(undefined, 'e4', 'e5', 'Nf3', 'Nc6', 'Nxe5');
  assert.deepEqual(findCapture(before, after), { from: 'f3', to: 'e5', square: 'e5', piece: 'bP' });

  const reply = play(undefined, 'e4', 'e5', 'Nf3', 'Nc6', 'Nxe5', 'Nxe5');
  assert.deepEqual(findCapture(reply.before, reply.after), { from: 'c6', to: 'e5', square: 'e5', piece: 'wN' });
});

test('a pawn taken in passing stood beside the square the other one lands on', () => {
  const white = play(undefined, 'e4', 'a6', 'e5', 'd5', 'exd6');
  assert.deepEqual(findCapture(white.before, white.after), { from: 'e5', to: 'd6', square: 'd5', piece: 'bP' });
  const black = play(undefined, 'a3', 'd5', 'a4', 'd4', 'e4', 'dxe3');
  assert.deepEqual(findCapture(black.before, black.after), { from: 'd4', to: 'e3', square: 'e4', piece: 'wP' });
});

test('a promotion can capture too', () => {
  for (const promotion of ['Q', 'N']) {
    const { before, after } = play('3rk3/4P3/8/8/8/8/8/4K3 w - - 0 1', `exd8=${promotion}`);
    assert.deepEqual(findCapture(before, after), { from: 'e7', to: 'd8', square: 'd8', piece: 'bR' });
  }
});

test('nothing is taken by other moves', () => {
  for (const sans of [['e4'], ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O']]) {
    const { before, after } = play(undefined, ...sans);
    assert.equal(findCapture(before, after), null);
  }
  const promotion = play('4k3/P7/8/8/8/8/8/4K3 w - - 0 1', 'a8=Q');
  assert.equal(findCapture(promotion.before, promotion.after), null);
});

test('only a single move forward takes a piece, not a step back, a jump or another game', () => {
  const { before, after } = play(undefined, 'e4', 'e5', 'Nf3', 'Nc6', 'Nxe5');
  assert.equal(findCapture(after, before), null, 'a step back');
  assert.equal(findCapture(new Chess().fen(), after), null, 'a jump of several moves');
  assert.equal(findCapture(after, new Chess().fen()), null, 'a new game');
  assert.equal(findCapture(after, after), null, 'the same position');
  // The pieces are where the capture would put them, but it is another game.
  assert.equal(findCapture(before, after.replace(/\d+$/, '40')), null, 'another move number');
  assert.equal(findCapture('', after), null, 'no position before');
  assert.equal(findCapture('8/8/8/8/8/8/8/8 w - - 0 1', after), null, 'a board without kings');
});

test('the slide is over before react-chessboard places the piece', () => {
  // Its timer starts a few frames before the slide does, so a slide of the same length is cut short.
  const css = readFileSync(path.resolve(process.cwd(), 'src/boardAppearance.css'), 'utf8');
  const slide = Number(css.match(/\[data-piece\]\[style\*="transform"\]\s*\{[^}]*transition-duration:\s*(\d+)ms !important/)![1]);
  assert.ok(boardMotionOptions(false).animationDurationInMs - slide >= 40, `${slide} ms`);
  const leave = Number(css.match(/\.captured-piece\s*\{[^}]*animation:\s*capturedPiece \d+ms cubic-bezier\([^)]*\) (\d+)ms/)![1]);
  assert.ok(leave < slide, 'the taken piece sets off when it is hit');
});

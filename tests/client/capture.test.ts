import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Chess } from 'chess.js';
import { HIT_MS, NOTHING_TAKEN, takeWithMove, type TakenPieces } from '../../src/utils/capture';
import { flightFrames } from '../../src/utils/captureFlight';
import { boardMotionOptions } from '../../src/utils/moveHighlights';

/** What the one move between two positions took, from where it came and where it stood. */
function findCapture(before: string, after: string) {
  const { latest } = takeWithMove(NOTHING_TAKEN, before, after, null);
  return latest && { from: latest.from, to: latest.to, square: latest.square, piece: latest.piece };
}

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

test('a taken piece goes to the side that took it, past the moves that follow', () => {
  const game = new Chess();
  let taken: TakenPieces = NOTHING_TAKEN;
  const step = (san: string, drop: { from: string; to: string } | null = null) => {
    const before = game.fen();
    game.move(san);
    taken = takeWithMove(taken, before, game.fen(), drop);
    return taken;
  };
  const underWay = () => Object.fromEntries(Object.entries(taken.leaving).map(([side, piece]) => [side, piece.piece]));
  for (const san of ['e4', 'e5', 'Nf3', 'Nc6']) assert.deepEqual(step(san), NOTHING_TAKEN);

  step('Nxe5');
  assert.deepEqual(underWay(), { w: 'bP' });
  // The answer comes while the pawn is still on its way. Neither cuts the other short.
  step('Nxe5');
  assert.deepEqual(underWay(), { w: 'bP', b: 'wN' });
  assert.equal(taken.latest?.piece, 'wN');
  step('d4');
  assert.deepEqual(underWay(), { w: 'bP', b: 'wN' });
  assert.equal(taken.latest, null, 'a quiet move takes nothing');
  step('Bd6');
  step('dxe5');
  assert.deepEqual(underWay(), { w: 'bN', b: 'wN' }, 'the next piece takes the place of the last one');

  // Undoing puts the piece back on the board, so nothing may be under way.
  assert.deepEqual(takeWithMove(taken, game.fen(), new Chess().fen(), null), NOTHING_TAKEN);
});

test('a dropped piece takes at once, a sliding one when it arrives', () => {
  const { before, after } = play(undefined, 'e4', 'e5', 'Nf3', 'Nc6', 'Nxe5');
  const hitAfter = (drop: { from: string; to: string } | null) => takeWithMove(NOTHING_TAKEN, before, after, drop).latest?.hitAfter;
  assert.equal(hitAfter({ from: 'f3', to: 'e5' }), 0);
  assert.equal(hitAfter(null), HIT_MS);
  assert.equal(hitAfter({ from: 'c6', to: 'e5' }), HIT_MS, 'a drop that is not this move');
});

test('the flight starts on the square, rises over the board and ends where the piece is counted', () => {
  // The picture need not fill the box of the piece: sculpted ones reach out of it.
  const copy = { x: 10, y: 20, width: 80, height: 80 };
  const picture = { x: 2, y: 0, width: 96, height: 108 };
  const square = { x: 300, y: 200, width: 72, height: 81 };
  const tray = { x: 40, y: 700, width: 20, height: 20 };
  const flight = flightFrames({ copy, picture, square, tray, push: { x: 1, y: 0 } });

  // It grows and shrinks around the middle of its picture, so that the two do not disturb each other.
  // All in parts of the copy, which is as wide as a square: the board can change its size meanwhile.
  assert.equal(flight.origin, '50% 42.5%');
  const [start, risen, end] = flight.path.map(({ translate }) => {
    const [x, y] = String(translate).split(' ').map(part => Number(part.match(/^(.+)%$/)![1]) / 100 * 80);
    return { x: 50 + x, y: 54 + y };
  });
  assert.deepEqual(start, { x: 336, y: 240.5 });
  assert.deepEqual(end, { x: 50, y: 710 });
  assert.ok(risen.y < start.y, 'it rises');
  assert.ok(risen.x > start.x, 'it gives way to the piece that takes it');

  const sizes = flight.size.map(({ scale }) => Number(scale));
  assert.equal(sizes[0], 0.75, 'as large as on its square');
  assert.ok(sizes[1] > sizes[0], 'it comes closer');
  assert.equal(sizes.at(-1), 0.25, 'its square is as large as the place in the tray');
});

test('the slide is over before react-chessboard places the piece', () => {
  // Its timer starts a few frames before the slide does, so a slide of the same length is cut short.
  const css = readFileSync(path.resolve(process.cwd(), 'src/boardAppearance.css'), 'utf8');
  const slide = Number(css.match(/\[data-piece\]\[style\*="transform"\]\s*\{[^}]*transition-duration:\s*(\d+)ms !important/)![1]);
  assert.ok(boardMotionOptions(false).animationDurationInMs - slide >= 40, `${slide} ms`);
  assert.ok(HIT_MS < slide, 'the taken piece sets off when it is hit');
});

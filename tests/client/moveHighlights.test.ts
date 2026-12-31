import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';
import {
  buildMoveOptionSquares,
  boardMotionOptions,
  buildCurrentSquareStyles,
  findCheckedKingSquare,
} from '../../src/utils/moveHighlights';

test('buildMoveOptionSquares distinguishes source square and quiet destinations', () => {
  const game = new Chess();
  const squares = buildMoveOptionSquares(game, 'e2');

  assert.deepEqual(Object.keys(squares).sort(), ['e2', 'e3', 'e4']);
  assert.match(String(squares.e2.backgroundImage), /var\(--board-selected-bg\)/);
  assert.deepEqual(Object.keys(squares.e2), ['backgroundImage']);
  assert.match(String(squares.e3.backgroundImage), /var\(--board-legal-bg\)/);
  assert.match(String(squares.e3.backgroundImage), /^radial-gradient\(circle.*--board-legal-bg.*transparent/);
  assert.deepEqual(Object.keys(squares.e3), ['backgroundImage']);
  assert.match(String(squares.e4.backgroundImage), /var\(--board-legal-bg\)/);
  assert.deepEqual(Object.keys(squares.e4), ['backgroundImage']);
});

test('a piece that can be taken glows, and its square is left alone', () => {
  const capture = new Chess('4k3/8/8/8/3p4/4P3/8/4K3 w - - 0 1');
  const styles = buildMoveOptionSquares(capture, 'e3');
  assert.deepEqual(styles.d4, { '--piece-glow': 'var(--board-capture-glow)' });
  assert.equal('--piece-glow' in styles.e4, false);
});

test('en passant has no piece to light up, so its dot takes the capture color', () => {
  const enPassant = new Chess('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
  const styles = buildMoveOptionSquares(enPassant, 'e5');
  assert.match(String(styles.d6.backgroundImage), /^radial-gradient\(circle.*var\(--board-capture-color\).*transparent/);
  assert.match(String(styles.e6.backgroundImage), /var\(--board-legal-bg\)/);
  assert.deepEqual(Object.keys(styles.d6), ['backgroundImage']);
});

test('the glow and the highlights of its square do not replace each other', () => {
  const capture = new Chess('4k3/8/8/8/3p4/4P3/8/4K3 w - - 0 1');
  const styles = buildCurrentSquareStyles({
    optionSquares: buildMoveOptionSquares(capture, 'e3'),
    lastMove: { from: 'd5', to: 'd4' },
    invalidMoveSquare: 'd4',
  });
  assert.match(String(styles.d4.backgroundImage), /--board-invalid-bg.*--board-last-move-bg/);
  assert.equal((styles.d4 as Record<string, unknown>)['--piece-glow'], 'var(--board-capture-glow)');
});

test('buildMoveOptionSquares returns empty object for missing source square', () => {
  const game = new Chess();
  assert.deepEqual(buildMoveOptionSquares(game, null), {});
});

test('last move, selection, and invalid move each have different highlights', () => {
  const game = new Chess();
  game.move('e4');
  const optionSquares = buildMoveOptionSquares(game, 'e7');
  const styles = buildCurrentSquareStyles({
    optionSquares,
    lastMove: { from: 'e2', to: 'e4' },
    invalidMoveSquare: 'e4',
  });

  assert.match(String(styles.e7.backgroundImage), /var\(--board-selected-bg\)/);
  assert.match(String(styles.e2.backgroundImage), /var\(--board-last-move-bg\)/);
  assert.match(String(styles.e4.backgroundImage), /var\(--board-invalid-bg\)/);
});

test('selected square takes priority over the previous move highlight', () => {
  const styles = buildCurrentSquareStyles({
    optionSquares: { e4: { backgroundImage: 'linear-gradient(var(--board-selected-bg), var(--board-selected-bg))' } },
    lastMove: { from: 'e2', to: 'e4' },
  });
  assert.match(String(styles.e4.backgroundImage), /var\(--board-selected-bg\)/);
});

test('only the checked side king is highlighted, for both colors', () => {
  const normal = new Chess();
  assert.equal(findCheckedKingSquare(normal), null);

  const whiteInCheck = new Chess('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1');
  const blackInCheck = new Chess('4k3/4R3/8/8/8/8/8/4K3 b - - 0 1');
  assert.equal(findCheckedKingSquare(whiteInCheck), 'e1');
  assert.equal(findCheckedKingSquare(blackInCheck), 'e8');

  const styles = buildCurrentSquareStyles({
    optionSquares: {},
    checkedKingSquare: findCheckedKingSquare(whiteInCheck),
  });
  assert.match(String(styles.e1.backgroundImage), /var\(--board-check-bg\)/);
  assert.deepEqual(Object.keys(styles.e1), ['backgroundImage']);
});

test('check and invalid feedback preserve underlying selection and last move cues', () => {
  const selected = new Chess();
  const optionSquares = buildMoveOptionSquares(selected, 'e2');
  const highlighted = buildCurrentSquareStyles({
    optionSquares,
    lastMove: { from: 'e2', to: 'e4' },
    checkedKingSquare: 'e2',
  });
  assert.match(String(highlighted.e2.backgroundImage), /var\(--board-check-bg\)/);
  assert.match(String(highlighted.e4.backgroundImage), /var\(--board-legal-bg\)/);

  const invalid = buildCurrentSquareStyles({
    optionSquares,
    lastMove: { from: 'e2', to: 'e4' },
    checkedKingSquare: 'e2',
    invalidMoveSquare: 'e2',
  });
  assert.match(String(invalid.e2.backgroundImage), /var\(--board-invalid-bg\)/);
  assert.match(String(highlighted.e2.backgroundImage), /^radial-gradient.*--board-check-bg.*--board-selected-bg/);
  assert.match(String(invalid.e2.backgroundImage), /--board-invalid-bg.*--board-check-bg/);
  assert.match(String(highlighted.e4.backgroundImage), /--board-legal-bg.*--board-last-move-bg/);
  for (const styles of [highlighted, invalid]) {
    for (const style of Object.values(styles)) {
      assert.deepEqual(Object.keys(style), ['backgroundImage']);
    }
  }
});

test('light and dark board themes define shared square highlight tokens', () => {
  const css = readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
  for (const token of [
    '--board-selected-bg', '--board-legal-bg',
    '--board-last-move-bg', '--board-check-bg', '--board-invalid-bg',
  ]) {
    assert.equal(css.split(token + ':').length - 1, 2, token);
  }
  for (const removed of [
    '--board-selected-ring', '--board-legal-dot', '--board-capture-edge',
    '--board-check-ring', '--board-capture-bg',
  ]) {
    assert.doesNotMatch(css, new RegExp(removed));
  }
});

type Rgba = [number, number, number, number];

function parseCssColor(value: string): Rgba {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgba = value.match(/^rgba\(([^)]+)\)$/);
  assert.ok(rgba, `unsupported color ${value}`);
  const [r, g, b, a] = rgba[1].split(',').map((part) => Number(part.trim()));
  return [r, g, b, a];
}

function relativeLuminance([r, g, b]: Rgba): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(one: Rgba, other: Rgba): number {
  const a = relativeLuminance(one);
  const b = relativeLuminance(other);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function readThemeTokens(css: string, token: string): string[] {
  return [...css.matchAll(new RegExp(`${token}:\\s*([^;]+);`, 'g'))].map((match) => match[1].trim());
}

// Red and green look alike to many people, so the glow must differ in lightness
// too: a pale edge for the dark squares, a deep red around it for the light ones.
test('the capture glow is lighter or darker than every square it falls on', () => {
  const css = readFileSync(path.resolve(process.cwd(), 'src/boardAppearance.css'), 'utf8');
  const edge = parseCssColor(css.match(/--board-capture-glow:\s*drop-shadow\(0 0 [\d.]+cqw (#[0-9a-f]{6})\)/)![1]);
  const [red] = readThemeTokens(css, '--board-capture-color').map(parseCssColor);
  const darkSquares = readThemeTokens(css, '--board-square-dark');
  const lightSquares = readThemeTokens(css, '--board-square-light');
  assert.equal(darkSquares.length, 6);
  assert.equal(lightSquares.length, 6);
  for (const square of darkSquares) assert.ok(contrast(edge, parseCssColor(square)) >= 3, `edge on ${square}`);
  for (const square of lightSquares) assert.ok(contrast(red, parseCssColor(square)) >= 2, `red on ${square}`);
});

test('the selected square stands out on light and dark squares of every board', () => {
  const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), 'utf8');
  const selected = readThemeTokens(read('src/index.css'), '--board-selected-bg').map(parseCssColor);
  assert.equal(selected.length, 2);
  const boards = read('src/boardAppearance.css');
  for (const token of ['--board-square-light', '--board-square-dark']) {
    // The three boards in the light theme come first, then the same three in the dark one.
    readThemeTokens(boards, token).map(parseCssColor).forEach((square, index) => {
      const [r, g, b, alpha] = selected[index < 3 ? 0 : 1];
      const tint = [r, g, b].map((channel, i) => square[i] * (1 - alpha) + channel * alpha);
      const ratio = contrast([tint[0], tint[1], tint[2], 1], square);
      assert.ok(ratio >= 1.75, `${token} ${index}: ${ratio.toFixed(2)}`);
    });
  }
});

test('move animation respects reduced motion while the drag ghost stays visible', () => {
  const normal = boardMotionOptions(false);
  assert.equal(normal.showAnimations, true);
  assert.equal(normal.animationDurationInMs, 175);
  assert.ok(normal.draggingPieceGhostStyle.opacity > 0 && normal.draggingPieceGhostStyle.opacity < 1);
  const reduced = boardMotionOptions(true);
  assert.equal(reduced.showAnimations, false);
  assert.equal(reduced.animationDurationInMs, 0);
  assert.deepEqual(reduced.draggingPieceGhostStyle, normal.draggingPieceGhostStyle);
});

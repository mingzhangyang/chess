import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { modernPieces } from '../../src/components/ModernPieces';
import { sculptedPieces } from '../../src/components/SculptedPieces';
import { MATERIALS } from '../../src/hooks/useBoardAppearance';
import { SPRITE, TILTS } from '../../src/utils/boardTilt';

const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≈ ${expected}`);

for (const [screen, { aspect, style, squareTilt }] of Object.entries(TILTS)) {
  test(`squares shrink towards the far edge, from whichever side the board is seen (${screen})`, () => {
    const widths = [1, 2, 3, 4, 5, 6, 7, 8].map(rank => squareTilt(`e${rank}`, 'w').boxWidth);
    assert.equal(widths[0], 1);
    for (let row = 1; row < 8; row++) assert.ok(widths[row] < widths[row - 1]);
    assert.ok(widths[7] > 0.75, 'the far row stays big enough to tap');
    for (const square of ['a1', 'c4', 'h8']) {
      const opposite = 'hgfedcba'['abcdefgh'.indexOf(square[0])] + (9 - Number(square[1]));
      assert.deepEqual(squareTilt(square, 'w'), squareTilt(opposite, 'b'));
    }
  });

  test(`squares off the middle lean, which widens the box around them (${screen})`, () => {
    const [a, b, d, e, h] = ['a3', 'b3', 'd3', 'e3', 'h3'].map(square => squareTilt(square, 'w').boxWidth);
    near(d, e);
    near(a, h);
    assert.ok(b > d && a > b);
  });

  test(`pieces stand upright: their stretch undoes how much the row is flattened (${screen})`, () => {
    for (const rank of [1, 5, 8]) {
      const { boxWidth, upright } = squareTilt(`d${rank}`, 'w');
      // A row further away is flattened more, in step with its width.
      near(upright * boxWidth, squareTilt('d1', 'w').upright);
      assert.ok(upright > 1);
    }
  });

  test(`the tilted board fits the width of its area and is lower than a flat one (${screen})`, () => {
    assert.ok(aspect > 0.6 && aspect < 0.95, String(aspect));
    assert.ok(parseFloat(String(style.width)) < 100);
    assert.equal(style.overflow, 'visible');
    assert.match(String(style.transform), /^perspective\(.+\) rotateX\(.+\)$/);
  });
}

test('on a tall screen the board leans less, which makes its rows higher', () => {
  assert.ok(TILTS.tall.aspect > TILTS.wide.aspect);
  assert.ok(TILTS.tall.squareTilt('e8', 'w').upright < TILTS.wide.squareTilt('e8', 'w').upright);
});

test('every material has an image of every piece, which reaches above its square', () => {
  const images = MATERIALS.flatMap(material => {
    assert.deepEqual(Object.keys(sculptedPieces[material]).sort(), Object.keys(modernPieces).sort());
    return Object.values(sculptedPieces[material]).map(Piece => {
      const html = renderToStaticMarkup(React.createElement(Piece));
      assert.match(html, /^<svg/);
      return html.match(/href="([^"]+)"/)![1];
    });
  });
  assert.equal(new Set(images).size, MATERIALS.length * 12);
  for (const image of images) assert.ok(existsSync(fileURLToPath(image)), image);
  assert.ok(SPRITE.top > 1);
});

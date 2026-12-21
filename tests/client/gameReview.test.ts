import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { getReviewFrame, useGameReview } from '../../src/hooks/useGameReview';
import { MoveHistory } from '../../src/components/MoveHistory';

test('review snapshots use only historical moves and leave live state intact', () => {
  const game = new Chess();
  const fens = [game.fen()];
  for (const san of ['e4', 'd5', 'exd5', 'Qxd5']) fens.push(game.move(san).after);
  assert.deepEqual(getReviewFrame(fens, 0)?.squareStyles, {});
  assert.equal(getReviewFrame(fens, 2)?.fen, fens[2]);
  assert.deepEqual(getReviewFrame(fens, 2)?.captures, { w: [], b: [] });
  assert.deepEqual(getReviewFrame(fens, 3)?.captures, { w: ['p'], b: [] });
  assert.deepEqual(Object.keys(getReviewFrame(fens, 3)!.squareStyles), ['e4', 'd5']);
  assert.equal(getReviewFrame(fens, 4), null);
  assert.equal(getReviewFrame(fens, -1), null);
  assert.equal(getReviewFrame(['bad fen', fens[1]], 0), null);
  assert.equal(game.fen(), fens.at(-1));
});

test('a check in a historical frame highlights its king, including custom starts', () => {
  const game = new Chess('4k3/8/8/8/8/8/6r1/4K3 b - - 0 40');
  const fens = [game.fen(), game.move('Re2+').after, game.move('Kxe2').after];
  assert.ok(getReviewFrame(fens, 1)?.inCheck);
  assert.ok(getReviewFrame(fens, 1)?.squareStyles.e1);
});

test('review controls provide correct ply indexes from a black-to-move setup', () => {
  const game = new Chess('4k3/8/8/8/8/8/6r1/4K3 b - - 0 40');
  const fens = [game.fen(), game.move('Re2+').after, game.move('Kxe2').after];
  function Harness() {
    const review = useGameReview(fens);
    return React.createElement(MoveHistory, { review, moves: ['Re2+', 'Kxe2'], firstMoveNumber: 40, startsWithBlack: true });
  }
  const html = renderToStaticMarkup(React.createElement(I18nProvider, { children: React.createElement(Harness) }));
  assert.equal(html.match(/tabindex="0"/g)?.length, 1);
  assert.match(html, /data-ply="1"[^>]*>Re2\+<\/button>/);
  assert.match(html, /data-ply="2"[^>]*aria-current="step"[^>]*>Kxe2<\/button>/);
  for (const label of ['Previous move', 'Next move', 'Return to live game', 'Replay last move']) {
    assert.ok(html.includes(label));
  }
});

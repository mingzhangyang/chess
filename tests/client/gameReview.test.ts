import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { getReviewFrame, locateReviewPosition, useGameReview } from '../../src/hooks/useGameReview';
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

test('review follows its position when the retained history window slides', () => {
  const game = new Chess();
  const fens = [game.fen()];
  for (const san of ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']) fens.push(game.move(san).after);
  const window = fens.slice(0, 5);
  const selected = { index: 2, fen: fens[2] };
  assert.equal(locateReviewPosition(window, selected), 2);
  assert.equal(locateReviewPosition(fens.slice(1, 6), selected), 1);
  assert.equal(locateReviewPosition(fens.slice(2, 7), selected), 0);
  // Fallen off the old end: stay in review at the oldest retained position.
  assert.equal(locateReviewPosition(fens.slice(3, 7), selected), 0);
  // Removed by a takeback or reset: there is nothing left to show.
  assert.equal(locateReviewPosition(fens.slice(0, 2), selected), null);
  assert.equal(locateReviewPosition([fens[0]], { index: 0, fen: fens[0] }), null);
  const other = new Chess();
  const branch = [other.fen(), other.move('d4').after, other.move('d5').after, other.move('c4').after];
  assert.equal(locateReviewPosition(branch, selected), null);
});

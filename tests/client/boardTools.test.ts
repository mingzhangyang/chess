import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { BoardStage } from '../../src/components/BoardStage';
import { squareAt, toggleMark } from '../../src/utils/boardMarks';

test('annotation coordinates mirror on both axes when the board is flipped', () => {
  assert.equal(squareAt(0, 0, 'w'), 'a8');
  assert.equal(squareAt(0, 0, 'b'), 'h1');
  assert.equal(squareAt(4.2 / 8, 6.3 / 8, 'w'), 'e2');
  assert.equal(squareAt(3.8 / 8, 1.7 / 8, 'b'), 'e2');
  assert.equal(squareAt(0.5, 1, 'w'), null);
  assert.equal(squareAt(-0.01, 0.4, 'b'), null);
});

test('circles and directional arrows toggle independently', () => {
  const marks = toggleMark(toggleMark([], 'e2', 'e4'), 'e2', 'e2');
  assert.equal(marks.length, 2);
  assert.equal(toggleMark(marks, 'e4', 'e2').length, 3);
  assert.deepEqual(toggleMark(marks, 'e2', 'e4'), [{ from: 'e2', to: 'e2' }]);
});

test('board tools remain accessible while browsing a historical position', () => {
  const html = renderToStaticMarkup(React.createElement(I18nProvider, {
    children: React.createElement(BoardStage, {
      fen: '8/8/8/8/8/8/8/8 b - - 0 1', bottom: 'b', names: { w: 'Ada', b: 'Lin' },
      captures: { b: [], w: [] }, inCheck: false, finished: false, children: null,
      reviewLabel: 'Reviewing move 15',
    }),
  }));
  assert.match(html, /Board tools/);
  assert.match(html, /Flip board/);
  assert.match(html, /Full screen/);
  assert.match(html, /Annotate/);
  assert.match(html, /Clear annotations/);
  assert.match(html, /Reviewing move 15/);
});

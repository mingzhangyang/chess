import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { BoardStage } from '../../src/components/BoardStage';
import { toggleMark } from '../../src/utils/boardMarks';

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

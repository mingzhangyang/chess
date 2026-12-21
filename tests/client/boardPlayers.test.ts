import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { BoardStage } from '../../src/components/BoardStage';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import { capturesFromFens, capturesFromMoves, materialBalance } from '../../src/utils/boardPlayers';

test('captures agree for local and synchronized boards, including en passant and undo', () => {
  const game = new Chess();
  const fens = [game.fen()];
  for (const move of ['e4', 'a6', 'e5', 'd5', 'exd6', 'cxd6']) {
    game.move(move);
    fens.push(game.fen());
  }
  assert.deepEqual(capturesFromFens(fens), { w: ['p'], b: ['p'] });
  assert.deepEqual(capturesFromMoves(game.history({ verbose: true })), capturesFromFens(fens));
  game.undo();
  assert.deepEqual(capturesFromFens(fens.slice(0, -1)), { w: ['p'], b: [] });
  assert.equal(materialBalance(game.fen()), 1);
});

test('custom starting material is not capture history and promotion adds real material', () => {
  const game = new Chess('1r5k/P7/8/8/8/8/8/7K w - - 0 1');
  const start = game.fen();
  assert.equal(materialBalance(start), -4);
  assert.deepEqual(capturesFromFens([start]), { w: [], b: [] });
  game.move('axb8=Q+');
  assert.equal(materialBalance(game.fen()), 9);
  assert.deepEqual(capturesFromFens([start, game.fen()]), { w: ['r'], b: [] });
});

test('player rows follow orientation and stop showing turns at game end', () => {
  const game = new Chess();
  for (const move of ['e4', 'd5', 'exd5']) game.move(move);
  const render = (finished: boolean) => renderToStaticMarkup(
    React.createElement(I18nProvider, {
      children: React.createElement(BoardStage, {
        fen: game.fen(), bottom: 'b', names: { w: 'Ada', b: 'Lin' },
        captures: capturesFromMoves(game.history({ verbose: true })),
        inCheck: false, finished, children: null,
      }),
    }),
  );
  const html = render(false);
  assert.match(html, /data-player="w".*Ada.*Captured.*pawn.*\+1.*data-player="b".*Lin.*Black to move/);
  assert.doesNotMatch(render(true), /Black to move|White to move/);
});

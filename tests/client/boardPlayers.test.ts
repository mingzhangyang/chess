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

test('the side to move is marked until its clock takes over', () => {
  const render = (props: Partial<React.ComponentProps<typeof BoardStage>>) => renderToStaticMarkup(
    React.createElement(I18nProvider, {
      children: React.createElement(BoardStage, {
        fen: new Chess().fen(), bottom: 'w', names: { w: 'Ada', b: 'Lin' }, captures: { w: [], b: [] },
        inCheck: false, finished: false, clocks: { w: '5:00', b: '5:00' }, children: null, ...props,
      }),
    }),
  );
  const pill = />(Your turn|To move)</;
  // Clocks start only after both first moves, and until then nothing else says who begins.
  assert.equal(render({ you: 'w' }).match(pill)?.[1], 'Your turn');
  assert.equal(render({ you: 'b' }).match(pill)?.[1], 'To move');
  assert.equal(render({}).match(pill)?.[1], 'To move');
  assert.doesNotMatch(render({ you: 'w', clockRunning: true }), pill);
  assert.match(render({ you: 'w', clockRunning: true }), /White to move/);
  assert.doesNotMatch(render({ you: 'w', finished: true }), pill);
  // A position from earlier in the game is not one to move in.
  assert.equal(render({ you: 'w', reviewLabel: 'Reviewing move 1' }).match(pill)?.[1], 'To move');
});

function renderStage(props: Partial<React.ComponentProps<typeof BoardStage>>) {
  return renderToStaticMarkup(
    React.createElement(I18nProvider, {
      children: React.createElement(BoardStage, {
        fen: new Chess().fen(), bottom: 'w', names: { w: 'Ada', b: 'Lin' }, captures: { w: [], b: [] },
        inCheck: false, finished: false, children: null, ...props,
      }),
    }),
  );
}

function rowAttributes(html: string, color: 'w' | 'b') {
  return html.match(new RegExp(`<div data-player="${color}"[^>]*>`))?.[0] ?? '';
}

test('the whole row of the side to move stands out, even once the clocks run', () => {
  for (const clockRunning of [false, true]) {
    const html = renderStage({ you: 'w', clockRunning, clocks: { w: '5:00', b: '5:00' } });
    assert.match(rowAttributes(html, 'w'), /data-active="true"/);
    assert.match(rowAttributes(html, 'b'), /data-waiting="true"/);
    assert.doesNotMatch(rowAttributes(html, 'b'), /data-active/);
  }
  const finished = renderStage({ you: 'w', finished: true });
  assert.doesNotMatch(finished, /data-active|data-waiting/);
});

test('the turn label is strongest when the move is yours', () => {
  const label = (html: string) => html.match(/<span class="board-turn"[^>]*>/)?.[0] ?? '';
  assert.match(label(renderStage({ you: 'w' })), /data-you="true"/);
  // Waiting for someone else, or watching, is stated quietly.
  for (const props of [{ you: 'b' as const }, {}, { you: 'w' as const, reviewLabel: 'Reviewing move 1' }]) {
    assert.match(label(renderStage(props)), /^<span class="board-turn"/);
    assert.doesNotMatch(label(renderStage(props)), /data-you/);
  }
  assert.match(label(renderStage({ you: 'w', inCheck: true })), /data-you="true" data-check="true"/);
  assert.match(label(renderStage({ you: 'b', inCheck: true })), /"board-turn" data-check="true"/);
});

test('the board frame lights up on your turn and turns red in check', () => {
  const stage = (html: string) => html.match(/<div class="board-stage[^>]*>/)?.[0] ?? '';
  assert.match(stage(renderStage({ you: 'w' })), /data-turn="you"/);
  assert.doesNotMatch(stage(renderStage({ you: 'b' })), /data-turn/);
  assert.doesNotMatch(stage(renderStage({})), /data-turn/);
  assert.doesNotMatch(stage(renderStage({ you: 'w', finished: true })), /data-turn/);
  assert.doesNotMatch(stage(renderStage({ you: 'w', reviewLabel: 'Reviewing move 1' })), /data-turn/);
  assert.match(stage(renderStage({ you: 'w', inCheck: true })), /data-check="true"/);
});

test('a finished game keeps its result on the board and marks the winner', () => {
  const result = {
    winner: 'b' as const, outcome: 'loss' as const, text: 'You lost · Checkmate',
    actions: React.createElement('button', { type: 'button' }, 'View result'),
  };
  const html = renderStage({ you: 'w', finished: true, result });
  assert.match(html, /class="board-result"[^>]*data-outcome="loss"[^>]*>.*You lost · Checkmate.*View result/);
  assert.match(html, /data-player="b"[^]*?Winner[^]*?data-player="w"/);
  assert.doesNotMatch(html.slice(html.indexOf('data-player="w"')), /Winner/);
  // Reviewing earlier moves hides the result until the review ends.
  assert.doesNotMatch(renderStage({ you: 'w', finished: false, result }), /board-result/);

  const draw = renderStage({ you: 'w', finished: true, result: { winner: null, outcome: 'draw', text: 'Draw · Stalemate' } });
  assert.equal(draw.match(/½/g)?.length, 2);
  assert.doesNotMatch(draw, /Winner/);
});

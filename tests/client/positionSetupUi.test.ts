import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BoardStage } from '../../src/components/BoardStage';
import Lobby from '../../src/components/Lobby';
import PositionSetupRoom from '../../src/components/PositionSetupRoom';
import { I18nProvider } from '../../src/i18n/I18nContext';

const noop = () => undefined;
const render = (element: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nProvider, null, element));
const setupRoom = (props: Partial<ComponentProps<typeof PositionSetupRoom>>) => render(createElement(PositionSetupRoom, {
  initialFen: null, fromLink: false, startEditing: false, onLeave: noop, onPlay: noop, ...props,
}));
const lobby = (props: Partial<ComponentProps<typeof Lobby>> = {}) => render(createElement(Lobby, {
  onJoinMultiplayer: noop, onSearch: noop, onMatch: noop, onJoinSinglePlayer: noop,
  onPlayFamousGame: noop, onWatchFamousGame: noop, onLanguageChange: noop, ...props,
}));
const ROOK_ENDING = '4k3/7R/1r6/5K2/4P3/8/8/8 b - - 0 1';

test('every board offers its position as a link', () => {
  const html = render(createElement(BoardStage, {
    fen: ROOK_ENDING, bottom: 'w', names: { w: 'Ada', b: 'Lin' },
    captures: { b: [], w: [] }, inCheck: false, finished: false, children: null,
  }));
  assert.match(html, /Share position/);
});

test('a shared position opens ready to play the computer, share or edit', () => {
  const html = setupRoom({ initialFen: ROOK_ENDING, fromLink: true });
  assert.match(html, /A position shared as a link/);
  assert.match(html, /Black to move/);
  assert.match(html, /Play the computer from here/);
  assert.match(html, /Share link/);
  assert.match(html, /Edit position/);
  assert.doesNotMatch(html, /role="alert"/);
});

test('a link that cannot be read says so and shows the starting position', () => {
  const html = setupRoom({ initialFen: null, fromLink: true });
  assert.match(html, /could not be read/);
  assert.match(html, /White to move/);
});

test('setting up shows the pieces, the side to move and castling', () => {
  const html = setupRoom({ startEditing: true });
  assert.match(html, /Set up a position/);
  assert.equal((html.match(/<button[^>]*aria-label="(White|Black) (King|Queen|Rook|Bishop|Knight|Pawn)"/gi) ?? []).length, 12);
  assert.match(html, /Remove a piece/);
  assert.match(html, /Side to move/);
  assert.match(html, /White O-O-O/);
  assert.match(html, /Done/);
});

test('an impossible position cannot be played or shared', () => {
  const html = setupRoom({ initialFen: '4k3/8/8/8/8/8/8/4R1K1 w - - 0 1', fromLink: true });
  assert.match(html, /The side not to move is in check/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>.*Play the computer from here/);
});

test('the vs-computer tab offers to set up a position, and then plays from it', () => {
  assert.match(lobby({ openCustomPosition: true, onSetUpPosition: noop }), /Set up a position/);
  const html = lobby({ customPosition: ROOK_ENDING, openCustomPosition: true, onSetUpPosition: noop });
  assert.match(html, /<option value="custom" selected="">Your position<\/option>/);
  assert.match(html, /Edit position/);
  assert.match(html, /Black to move/);
  assert.match(html, /<button type="button" aria-pressed="true">Black<\/button>/);
});

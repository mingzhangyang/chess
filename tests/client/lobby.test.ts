import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Lobby from '../../src/components/Lobby';
import { I18nProvider } from '../../src/i18n/I18nContext';
import type { SavedSinglePlayerGame } from '../../src/utils/singlePlayerSavedGame';

const savedGame = { difficulty: 'easy', playerColor: 'w', moves: ['e4'] } as unknown as SavedSinglePlayerGame;

function render(props: Partial<ComponentProps<typeof Lobby>> = {}): string {
  return renderToStaticMarkup(createElement(I18nProvider, null, createElement(Lobby, {
    onJoinMultiplayer: () => undefined,
    onSearch: () => undefined,
    onMatch: () => undefined,
    onJoinSinglePlayer: () => undefined,
    onPlayFamousGame: () => undefined,
    onWatchFamousGame: () => undefined,
    onLanguageChange: () => undefined,
    onResumeSinglePlayer: () => undefined,
    ...props,
  })));
}

test('a saved game opens the vs-computer tab', () => {
  assert.match(render({ savedGame }), /id="difficulty"/);
  assert.match(render(), /id="userName"/);
});

test('an invite wins over a saved game and fills in the room', () => {
  const html = render({ savedGame, invitedRoomId: 'ABCDEFGHJK' });
  assert.match(html, /id="roomId"[^>]*value="ABCDEFGHJK"/);
  assert.match(html, /invited to room ABCDEFGHJK/);
  // The room already has a time control.
  assert.doesNotMatch(html, /id="time-control"/);
});

test('creating a room offers a time control', () => {
  assert.match(render(), /<select id="time-control"[\s\S]*?No time limit[\s\S]*?5 \+ 3/);
});

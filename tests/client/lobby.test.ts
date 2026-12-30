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
  // The room already has a time control, and joining it is the only thing to do.
  assert.doesNotMatch(html, /id="time-control"|Create Room|Find an opponent/);
  assert.match(html, /<button type="submit"[^>]*>(?:(?!<\/button>).)*Join Room<\/button>/);
});

test('creating a room offers a time control', () => {
  assert.match(render(), /<select id="time-control"[\s\S]*?No time limit[\s\S]*?5 \+ 3/);
});

test('creating a room and finding an opponent are offered side by side, ahead of joining by id', () => {
  const html = render();
  const order = ['id="userName"', 'id="time-control"', 'Create Room', 'Find an opponent', 'I have a room ID'];
  const positions = order.map((part) => html.indexOf(part));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  assert.ok(order.every((part) => html.includes(part)));
  assert.doesNotMatch(html, /id="roomId"/);
  assert.match(html, /grid-cols-2[^>]*><button type="submit"/);
});

test('a missing name is pointed out instead of disabling the buttons', () => {
  assert.match(render(), /<input id="userName"[^>]*required=""/);
  assert.doesNotMatch(render(), /disabled=""/);
});

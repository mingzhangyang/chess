import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TIME_CONTROLS } from '../../shared/realtimeProtocol';
import Lobby from '../../src/components/Lobby';
import { MiniBoard } from '../../src/components/MiniBoard';
import { FAMOUS_GAMES } from '../../src/data/famousGames';
import { I18nProvider } from '../../src/i18n/I18nContext';
import type { SavedSinglePlayerGame } from '../../src/utils/singlePlayerSavedGame';

const noop = () => undefined;
const lobby = (props: Partial<ComponentProps<typeof Lobby>> = {}) => renderToStaticMarkup(createElement(I18nProvider, null, createElement(Lobby, {
  onJoinMultiplayer: noop, onSearch: noop, onMatch: noop, onJoinSinglePlayer: noop,
  onPlayFamousGame: noop, onWatchFamousGame: noop, onLanguageChange: noop, ...props,
})));
const saved = { version: 1, difficulty: 'easy', playerColor: 'w', moves: ['e4'], updatedAt: 1 } as unknown as SavedSinglePlayerGame;
const radios = (html: string, name: string) => (html.match(/<input\b[^>]*>/g) ?? [])
  .filter((tag) => tag.includes('type="radio"') && tag.includes(`name="${name}"`));
const values = (tags: string[]) => tags.map((tag) => tag.match(/value="([^"]*)"/)?.[1]);

test('every time control is one tap away', () => {
  const html = lobby();
  const options = radios(html, 'time-control');
  assert.deepEqual(values(options), ['', ...TIME_CONTROLS]);
  assert.deepEqual(options.map((tag) => tag.includes('checked=""')), [true, false, false, false, false, false]);
  assert.match(html, /<legend[^>]*>Time control<\/legend>/);
  assert.match(html, /No time limit/);
  assert.match(html, /3 \+ 2/);
});

test('the difficulty ladder names every level for assistive technology and spells out the chosen one', () => {
  const html = lobby({ savedGame: saved, onResumeSinglePlayer: noop });
  const options = radios(html, 'difficulty');
  assert.deepEqual(values(options), ['easy', 'medium', 'hard', 'expert', 'grandmaster', 'wcd', 'custom']);
  for (const tag of options) assert.match(tag, /aria-label="[^"]+"/);
  assert.match(html, /<strong[^>]*>Easy<\/strong>[\s\S]*?Practice the basics\./);
});

test('each lobby page has one accented button: the next step', () => {
  const accents = (html: string) => (html.match(/class="[^"]*\bbutton-accent\b/g) ?? []).length;
  assert.equal(accents(lobby()), 1);
  assert.equal(accents(lobby({ savedGame: saved, onResumeSinglePlayer: noop })), 1);
  assert.equal(accents(lobby({ openFamousGames: true })), 0);
});

test('famous games are recognizable by their position', () => {
  for (const props of [{ openFamousGames: true }, { openFamousPractice: true }]) {
    assert.equal((lobby(props).match(/data-mini-board/g) ?? []).length, FAMOUS_GAMES.length);
  }
});

test('the theme can be changed before a game starts', () => {
  assert.match(lobby({ isDark: true, onToggleTheme: noop }), /<button[^>]*aria-label="Toggle color theme"/);
});

test('a mini board draws each piece once, from the side of the player, and stays out of the accessibility tree', () => {
  const draw = (bottom: 'w' | 'b') => renderToStaticMarkup(createElement(MiniBoard, { fen: '4k3/8/3K4/3P4/8/8/8/8 w - - 0 1', bottom }));
  const squares = (html: string) => [...html.matchAll(/data-piece="(\w+)" x="(\d+)" y="(\d+)"/g)].map(([, ...rest]) => rest.join()).sort();
  assert.match(draw('w'), /^<svg[^>]*aria-hidden="true"/);
  assert.deepEqual(squares(draw('w')), ['bK,192,0', 'wK,144,96', 'wP,144,144']);
  assert.deepEqual(squares(draw('b')), ['bK,144,336', 'wK,192,240', 'wP,192,192']);
});

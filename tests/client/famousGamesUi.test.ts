import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ComponentProps, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import FamousGameRoom from '../../src/components/FamousGameRoom';
import Lobby from '../../src/components/Lobby';
import { FAMOUS_GAMES, getFamousGame } from '../../src/data/famousGames';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { SUPPORTED_LANGUAGES } from '../../src/i18n/language';
import { translate } from '../../src/i18n/translations';

const render = (element: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, null, element));
const noop = () => undefined;
const renderLobby = (props: Partial<ComponentProps<typeof Lobby>> = {}) => render(createElement(Lobby, {
  onJoinMultiplayer: noop,
  onJoinSinglePlayer: noop,
  onPlayFamousGame: noop,
  onLanguageChange: noop,
  ...props,
}));
const renderRoom = (id: string) => render(createElement(FamousGameRoom, {
  game: getFamousGame(id)!, onLeave: noop, onNext: noop,
}));

test('famous games have their own lobby tab, whichever tab is open', () => {
  assert.match(renderLobby(), /aria-pressed="false"[^>]*>(?:(?!<\/button>).)*Famous Games<\/button>/);
  assert.doesNotMatch(renderLobby(), /Opera Game/);
});

test('the famous games tab lists every game with the number of moves to find', () => {
  const html = renderLobby({ openFamousGames: true });
  assert.match(html, /aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Famous Games<\/button>/);
  assert.equal(html.match(/data-famous-game=/g)?.length, FAMOUS_GAMES.length);
  assert.match(html, /data-famous-game="byrne-fischer-1956"(?:(?!<\/button>).)*Byrne vs Fischer(?:(?!<\/button>).)*9 moves to find/);
});

test('a famous game opens at its key position without giving the next move away', () => {
  const html = renderRoom('byrne-fischer-1956');
  assert.match(html, /<h1[^>]*>Byrne vs Fischer, 1956/);
  assert.match(html, /role="status"[^>]*>(?:(?!<\/p>).)*Find Fischer’s move/);
  assert.match(html, /Move 1 of 9/);
  // The opening can be reviewed, but the list stops at the position.
  assert.match(html, /data-ply="33"[^>]*>Kf1<\/button>/);
  assert.doesNotMatch(html, /data-ply="34"/);
  assert.doesNotMatch(html, />Be6</);
  assert.doesNotMatch(html, /Discovered checks/);
});

test('a game known only from a diagram starts its move list at the diagram', () => {
  const html = renderRoom('smothered-mate');
  assert.match(html, /Find Timman’s move/);
  assert.match(html, /Move 1 of 4/);
  assert.doesNotMatch(html, /data-ply=/);
});

test('famous game strings exist in all five languages', () => {
  const keys = ['gamesTab', 'gamesIntro', 'movesToFind', 'bestScore', 'progress', 'findMove', 'replying', 'wrongMove',
    'hinted', 'complete', 'hint', 'showMove', 'restart', 'watchRest', 'watchGame', 'nextGame'].map((key) => `famous.${key}`);
  for (const language of SUPPORTED_LANGUAGES) {
    for (const key of [...keys, 'app.famousTitle', 'app.famousDescription']) {
      assert.notEqual(translate(language, key), key, `${language} is missing ${key}`);
      if (language !== 'en' && key !== 'app.famousTitle') {
        assert.notEqual(translate(language, key), translate('en', key), `${language} reuses the English ${key}`);
      }
    }
    // Every language must fill in the same placeholders.
    for (const key of keys) {
      const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
      assert.deepEqual(placeholders(translate(language, key)), placeholders(translate('en', key)), `${language} ${key}`);
    }
  }
});

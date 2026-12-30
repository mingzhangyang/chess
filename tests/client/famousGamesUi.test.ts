import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ComponentProps, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import FamousGameRoom from '../../src/components/FamousGameRoom';
import FamousGameViewer from '../../src/components/FamousGameViewer';
import Lobby from '../../src/components/Lobby';
import { FAMOUS_GAMES, getFamousGame } from '../../src/data/famousGames';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { SUPPORTED_LANGUAGES } from '../../src/i18n/language';
import { translate } from '../../src/i18n/translations';

const render = (element: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, null, element));
const noop = () => undefined;
const renderLobby = (props: Partial<ComponentProps<typeof Lobby>> = {}) => render(createElement(Lobby, {
  onJoinMultiplayer: noop, onSearch: noop, onMatch: noop,
  onJoinSinglePlayer: noop,
  onPlayFamousGame: noop,
  onWatchFamousGame: noop,
  onLanguageChange: noop,
  ...props,
}));
const renderRoom = (id: string) => render(createElement(FamousGameRoom, {
  game: getFamousGame(id)!, onLeave: noop, onNext: noop,
}));
const renderViewer = (id: string) => render(createElement(FamousGameViewer, {
  game: getFamousGame(id)!, onLeave: noop, onNext: noop, onPractice: noop,
}));
const pressed = (html: string, label: string) => html.match(/<button\b(?:(?!<\/button>).)*<\/button>/g)
  ?.find((tag) => tag.endsWith(`${label}</button>`))?.match(/aria-pressed="(true|false)"/)?.[1];

test('famous games have their own lobby tab, whichever tab is open', () => {
  assert.match(renderLobby(), /aria-pressed="false"[^>]*>(?:(?!<\/button>).)*Famous Games<\/button>/);
  assert.doesNotMatch(renderLobby(), /Opera Game/);
});

test('the famous games tab lists every game to watch, with its length', () => {
  const html = renderLobby({ openFamousGames: true });
  assert.match(html, /aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Famous Games<\/button>/);
  assert.equal(html.match(/data-famous-game=/g)?.length, FAMOUS_GAMES.length);
  assert.match(html, /data-famous-game="byrne-fischer-1956"(?:(?!<\/button>).)*Byrne vs Fischer(?:(?!<\/button>).)*41 moves/);
  // Watching only: nothing to find here.
  assert.doesNotMatch(html, /moves to find/);
  assert.doesNotMatch(html, /data-famous-practice=/);
});

test('the lobby names watching, guessing and starting positions by what the player does', () => {
  // All three used to be called "famous games", which hid the difference.
  const famous = { en: /famous/i, zh: /名局/, fr: /célèbre/i, es: /célebre|famos/i, ja: /名局/ };
  for (const language of SUPPORTED_LANGUAGES) {
    assert.match(translate(language, 'famous.gamesTab'), famous[language], language);
    for (const key of ['famous.practiceTab', 'famous.title']) {
      assert.doesNotMatch(translate(language, key), famous[language], `${language} ${key}`);
    }
  }
  assert.equal(translate('zh', 'famous.gamesTab'), '名局欣赏');
});

test('famous game practice is chosen in the vs-computer tab', () => {
  const plain = renderLobby({ savedGame: null });
  assert.equal(pressed(renderLobby({ openFamousPractice: true }), 'vs Computer'), 'true');
  const html = renderLobby({ openFamousPractice: true });
  assert.equal(pressed(html, 'Guess the moves'), 'true');
  assert.equal(pressed(html, 'Play a game'), 'false');
  assert.equal(html.match(/data-famous-practice=/g)?.length, FAMOUS_GAMES.length);
  assert.match(html, /data-famous-practice="byrne-fischer-1956"(?:(?!<\/button>).)*Byrne vs Fischer(?:(?!<\/button>).)*9 moves to find/);
  assert.doesNotMatch(html, /id="difficulty"/);
  assert.doesNotMatch(plain, /data-famous-practice=/);
});

test('a famous game to watch shows every move and takes no moves from the player', () => {
  const html = renderViewer('byrne-fischer-1956');
  assert.match(html, /<h1[^>]*><span[^>]*>Byrne vs Fischer, 1956/);
  assert.match(html, /Guess the moves<\/button>/);
  assert.match(html, /data-ply="1"[^>]*>Nf3<\/button>/);
  assert.match(html, /data-ply="82"/);
  assert.doesNotMatch(html, /data-ply="83"/);
  assert.match(html, /aria-label="Play"/);
  assert.match(html, /Key position/);
  assert.match(html, /Discovered checks/);
  assert.doesNotMatch(html, /Find Fischer’s move/);
  assert.doesNotMatch(html, />Hint</);
  assert.doesNotMatch(html, /moves to find|Move 1 of 9/);
});

test('a game known only from a diagram is watched from the diagram', () => {
  const html = renderViewer('smothered-mate');
  assert.match(html, /data-ply=/);
  assert.doesNotMatch(html, /Find Timman’s move/);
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
    'hinted', 'complete', 'hint', 'showMove', 'restart', 'watchRest', 'watchGame', 'nextGame', 'gameLength',
    'playGame', 'practiceTab', 'practiceIntro', 'play', 'pause', 'fromStart', 'keyPosition'].map((key) => `famous.${key}`);
  for (const language of SUPPORTED_LANGUAGES) {
    for (const key of [...keys, 'app.famousTitle', 'app.famousDescription', 'app.famousWatchDescription']) {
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

import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Lobby from '../../src/components/Lobby';
import { RatingTestPanel, formatRatingProgress } from '../../src/components/RatingTestPanel';
import SinglePlayerRoom from '../../src/components/SinglePlayerRoom';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { SUPPORTED_LANGUAGES } from '../../src/i18n/language';
import { TRANSLATIONS, translate } from '../../src/i18n/translations';
import { RATED_OPPONENTS } from '../../src/utils/ratedOpponents';
import { playRatedGame, startRatingTest, type RatedGame, type RatingTest } from '../../src/utils/ratingTest';

const noop = () => undefined;
const render = (element: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, null, element));
const panel = (state: RatingTest | null) => render(createElement(RatingTestPanel, { test: state, onStart: noop, onPlay: noop, onClear: noop }));
const withResults = (scores: Array<0 | 0.5 | 1>, opponent = 1500): RatingTest =>
  ({ ...startRatingTest('club'), results: scores.map((score) => ({ opponent, score })) });
const t = (key: string, params?: Record<string, string | number>) => translate('en', key, params);
const room = (game: RatedGame | null) => render(createElement(SinglePlayerRoom, {
  difficulty: game ? 'rated' : 'easy',
  rated: game ? { game, summary: 'the summary', onMoves: () => true, onFinish: noop, onNext: noop } : undefined,
  onLeave: noop, isDark: false, isSoundEnabled: true, onToggleTheme: noop, onToggleSound: noop,
}));

test('the vs-computer tab offers the level test', () => {
  const html = render(createElement(Lobby, {
    onJoinMultiplayer: noop, onSearch: noop, onMatch: noop, onJoinSinglePlayer: noop, onPlayFamousGame: noop, onWatchFamousGame: noop, onLanguageChange: noop,
    ratingTestPanel: 'the panel', openRatingTest: true,
  }));
  assert.match(html, /aria-pressed="true"[^>]*>Level test<\/button>/);
  assert.match(html, /the panel/);
  assert.doesNotMatch(html, /name="difficulty"/);
});

test('a new test starts with a self-assessment and states its rules', () => {
  const html = panel(null);
  for (const label of ['Beginner', 'Casual player', 'Club player', 'Strong club player']) assert.match(html, new RegExp(label));
  assert.match(html, /Resigning counts as a loss/);
  assert.match(html, /Start the test/);
});

test('before six games the panel shows progress, not a rating', () => {
  const html = panel(withResults([1, 0, 0.5]));
  assert.match(html, /Games finished: 3 of 6/);
  assert.match(html, /1500 · Win/);
  assert.match(html, /1500 · Loss/);
  assert.match(html, /1500 · Draw/);
  assert.doesNotMatch(html, /Your level/);
  assert.match(html, /Next game/);
});

test('an unfinished game can be continued', () => {
  assert.match(panel(playRatedGame(startRatingTest('club'))), /Continue the game/);
});

test('after six games the panel shows the range and what it is not', () => {
  const html = panel(withResults([1, 0, 1, 0, 1, 0]));
  assert.match(html, /1300–1700/);
  assert.match(html, /80% likely after 6 games/);
  assert.match(html, /not an official FIDE rating/);
});

test('the progress line covers every kind of result', () => {
  assert.equal(formatRatingProgress(withResults([1]), t), 'Games finished: 1 of 6');
  assert.match(formatRatingProgress(withResults([1, 0, 1, 0, 1, 0]), t), /^Your level: 1300–1700 \(80% likely after 6 games\)$/);
  assert.match(formatRatingProgress(withResults([0, 0, 0, 0, 0, 0], RATED_OPPONENTS[0].rating), t), /^Your level: Below \d+ /);
  assert.match(formatRatingProgress(withResults([1, 1, 1, 1, 1, 1], RATED_OPPONENTS.at(-1)!.rating), t), /^Your level: Above \d+ /);
});

test('a rated room has no take-backs, restarts, color swaps or engine settings', () => {
  const rated = room({ opponent: 1500, playerColor: 'b', moves: ['e4'] });
  const normal = room(null);
  for (const label of ['Undo Move', 'Reset Game', 'Swap Colors', 'Advanced AI settings']) {
    assert.match(normal, new RegExp(label));
    assert.doesNotMatch(rated, new RegExp(label));
  }
  assert.match(rated, /Resign/);
  assert.match(rated, /\(1500\)/);
  // The saved moves are back on the board, seen from Black.
  assert.match(rated, /Playing as <strong[^>]*>Black/);
});

test('every language has every level-test text, with the same placeholders', () => {
  const flatten = (value: unknown, prefix = ''): Array<[string, string]> => (typeof value === 'string'
    ? [[prefix, value]]
    : Object.entries(value as object).flatMap(([key, entry]) => flatten(entry, `${prefix}.${key}`)));
  const texts = (language: (typeof SUPPORTED_LANGUAGES)[number]) =>
    flatten((TRANSLATIONS[language] as unknown as { rating: unknown }).rating);
  const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
  const english = texts('en');
  assert.ok(english.length > 15);
  for (const language of SUPPORTED_LANGUAGES) {
    const translated = new Map(texts(language));
    assert.deepEqual([...translated.keys()], english.map(([key]) => key), language);
    for (const [key, text] of english) assert.equal(placeholders(translated.get(key)!), placeholders(text), `${language}${key}`);
  }
});

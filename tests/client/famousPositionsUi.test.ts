import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FAMOUS_POSITION_CATEGORIES } from '../../src/data/famousPositions';
import { SUPPORTED_LANGUAGES } from '../../src/i18n/language';
import { TRANSLATIONS, translate } from '../../src/i18n/translations';

const read = (relative: string): string => readFileSync(path.resolve(process.cwd(), relative), 'utf8');
const lobby = read('src/components/Lobby.tsx');
const room = read('src/components/SinglePlayerRoom.tsx');
const app = read('src/App.tsx');

const NEW_KEYS = [
  'famous.title',
  'famous.standardGame',
  'famous.playAs',
  'famous.goalLabel',
  'famous.sourceLabel',
  'famous.resumeDetail',
  ...FAMOUS_POSITION_CATEGORIES.map((category) => `famous.category.${category}`),
];

test('every famous-position string exists in all five languages', () => {
  for (const language of SUPPORTED_LANGUAGES) {
    for (const key of NEW_KEYS) {
      assert.notEqual(translate(language, key), key, `${language} is missing ${key}`);
      // French spells "Source" as English does; every other string must be translated.
      if (language !== 'en' && !(language === 'fr' && key === 'famous.sourceLabel')) {
        assert.notEqual(translate(language, key), translate('en', key), `${language} reuses the English ${key}`);
      }
    }
    assert.match(translate(language, 'famous.resumeDetail'), /\{position\}.*\{difficulty\}.*\{moveNumber\}/);
  }
  assert.ok(TRANSLATIONS.en);
});

test('the lobby offers a position picker grouped by category', () => {
  assert.match(lobby, /from '\.\.\/data\/famousPositions'/);
  assert.match(lobby, /<select\s+id="famous-position"/);
  assert.match(lobby, /<label htmlFor="famous-position"[\s\S]*?t\('famous\.title'\)/);
  assert.match(lobby, /FAMOUS_POSITION_CATEGORIES\.map/);
  assert.match(lobby, /<optgroup[^>]*label=\{t\(`famous\.category\.\$\{category\}`\)\}/);
  assert.match(lobby, /position\.name\[language\]/);
  assert.match(lobby, /<option value="">\{t\('famous\.standardGame'\)\}<\/option>/);
});

test('choosing a position shows its goal and a pressed-state colour choice', () => {
  assert.match(lobby, /selectedPosition\.goal\[language\]/);
  assert.match(lobby, /setPlayerColor\('w'\)[\s\S]*?aria-pressed=\{playerColor === 'w'\}/);
  assert.match(lobby, /setPlayerColor\('b'\)[\s\S]*?aria-pressed=\{playerColor === 'b'\}/);
  // The colour defaults to the side the position is set up for.
  assert.match(lobby, /setPlayerColor\(position\.playerColor\)/);
});

test('starting a game hands the chosen position and colour to the app', () => {
  assert.match(lobby, /onJoinSinglePlayer: \(difficulty: string, start\?: SinglePlayerStart\) => void/);
  assert.match(lobby, /onJoinSinglePlayer\(difficulty, selectedPosition \? \{ position: selectedPosition, playerColor \}\s+: selectedCustom \? \{ fen: selectedCustom, playerColor \} : undefined\)/);
  assert.match(app, /singlePlayerMode\.start|start: /);
  assert.match(app, /<SinglePlayerRoom[\s\S]*?position=\{singlePlayerMode\.start\?\.position/);
  assert.match(app, /<SinglePlayerRoom[\s\S]*?initialPlayerColor=\{singlePlayerMode\.start\?\.playerColor/);
});

test('the resume button names the saved position and counts moves from its start FEN', () => {
  assert.match(lobby, /getFamousPosition\(savedGame\.positionId\)/);
  assert.match(lobby, /'famous\.resumeDetail'/);
  assert.match(lobby, /getSavedGameMoveNumber\(savedGame\)/);
  assert.doesNotMatch(lobby, /Math\.floor\(savedGame\.moves\.length \/ 2\)/);
});

test('the lobby and app keep the chess runtime out of the initial bundle', () => {
  for (const source of [lobby, app]) {
    assert.doesNotMatch(source, /from 'chess\.js'/);
  }
  assert.doesNotMatch(read('src/data/famousPositions.ts'), /from 'chess\.js'/);
});

test('the room starts from the position, resets to it and keeps it when saving', () => {
  assert.match(room, /new Chess\(startFen\)/);
  assert.match(room, /applyGameState\(new Chess\(startFen\), null\)/);
  assert.doesNotMatch(room, /applyGameState\(new Chess\(\), null\)/);
  assert.match(room, /persistSinglePlayerGame\(getBrowserStorage\(\), nextGame, difficulty, color, Date\.now\(\), position\?\.id\)/);
  assert.match(room, /useState<'w' \| 'b'>\(restoredGame\?\.playerColor \?\? initialPlayerColor \?\? 'w'\)/);
});

test('the room shows the position name, goal and source, and numbers moves from its FEN', () => {
  assert.match(room, /position\.name\[language\]/);
  assert.match(room, /position\.goal\[language\]/);
  assert.match(room, /position\.source/);
  assert.match(room, /t\('famous\.goalLabel'\)/);
  assert.match(room, /<MoveHistory review=\{review\} moves=\{moveHistory\} firstMoveNumber=\{firstMoveNumber\} startsWithBlack=\{startsWithBlack\} \/>/);
  assert.match(room, /<MoveHistory review=\{review\} moves=\{moveHistory\} firstMoveNumber=\{firstMoveNumber\} startsWithBlack=\{startsWithBlack\} compact \/>/);
});

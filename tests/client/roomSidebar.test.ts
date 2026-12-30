import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MoveHistory } from '../../src/components/MoveHistory';
import SinglePlayerRoom from '../../src/components/SinglePlayerRoom';
import { I18nProvider } from '../../src/i18n/I18nContext';

const noop = () => undefined;
const read = (file: string) => readFileSync(path.resolve(process.cwd(), 'src/components', file), 'utf8');
const room = () => renderToStaticMarkup(createElement(I18nProvider, null, createElement(SinglePlayerRoom, {
  difficulty: 'easy', onLeave: noop, isDark: false, isSoundEnabled: true, onToggleTheme: noop, onToggleSound: noop,
})));

test('starting over is not the loudest button while a game is running', () => {
  const html = room();
  const reset = html.match(/<button\b(?:(?!<\/button>).)*Reset Game<\/button>/g) ?? [];
  assert.ok(reset.length > 0);
  for (const tag of reset) assert.doesNotMatch(tag, /button-accent/);
  // Online, the same button asks for a rematch once the game is over.
  assert.match(read('GameRoom.tsx'), /isGameFinished \? 'button-accent' : 'button-neutral'/);
});

test('the sidebar puts the game before the settings', () => {
  const html = room().split('<header')[1];
  const positions = ['Move history', 'Undo Move', 'Advanced AI settings', 'Board appearance', 'Export PGN', 'Leave Game']
    .map((text) => html.indexOf(text));
  assert.ok(positions.every((position) => position >= 0));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
});

test('the desktop move list keeps White and Black in columns', () => {
  const list = (props: object) => renderToStaticMarkup(createElement(I18nProvider, null,
    createElement(MoveHistory, { moves: ['e4', 'e5', 'Nf3'], ...props })));
  assert.equal((list({}).match(/data-move-row/g) ?? []).length, 2);
  assert.equal((list({ compact: true }).match(/data-move-row/g) ?? []).length, 0);
  // Black to move first: White's column stays, with a placeholder.
  assert.match(list({ moves: ['e5', 'Nf3'], startsWithBlack: true }), /data-move-row[^>]*>(?:<span[^>]*>[^<]*<\/span>){2}<span[^>]*>e5/);
});

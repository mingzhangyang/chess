import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Chess } from 'chess.js';
import { ChatExport } from '../../src/components/ChatExport';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { buildChatTranscript, lastMoveLabel, type TranscriptMessage } from '../../src/utils/chatExport';

function fensOf(...moves: string[]): string[] {
  const game = new Chess();
  return [game.fen(), ...moves.map((move) => { game.move(move); return game.fen(); })];
}

const names = { w: 'Alice', b: 'Claude (AI agent)' };
const NOON = new Date(2026, 11, 31, 12, 5).getTime();
const message = (text: string, more: Partial<TranscriptMessage> = {}): TranscriptMessage =>
  ({ senderName: 'Alice', text, timestamp: NOON, afterMove: '', ...more });

test('a message is labelled with the last move on the board', () => {
  assert.equal(lastMoveLabel([]), '');
  assert.equal(lastMoveLabel(fensOf()), '');
  assert.equal(lastMoveLabel(fensOf('e4')), '1. e4');
  assert.equal(lastMoveLabel(fensOf('e4', 'e5')), '1... e5');
  assert.equal(lastMoveLabel(fensOf('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'O-O')), '4. O-O');
});

test('the transcript names the players, and tells when and after which move each line was written', () => {
  const text = buildChatTranscript([
    message('Good luck!'),
    message('I want my share of the center.', { senderName: 'Claude (AI agent)', afterMove: '1... e5' }),
    message('Two\nlines', { afterMove: '1... e5', timestamp: NOON + 60_000 }),
  ], names, 'en');
  assert.equal(text, [
    'Alice – Claude (AI agent)',
    '',
    'Dec 31, 2026',
    '12:05 Alice: Good luck!',
    '12:05 [1... e5] Claude (AI agent): I want my share of the center.',
    '12:06 [1... e5] Alice: Two\nlines',
  ].join('\n'));
});

test('a game that goes on over several days has a line for each day', () => {
  const text = buildChatTranscript([message('one'), message('two'), message('three', { timestamp: NOON + 86_400_000 })], names, 'zh');
  assert.equal(text.match(/2026年12月31日/g)?.length, 1);
  assert.match(text, /two\n\n2027年1月1日\n12:05 Alice: three$/);
});

function render(messages: React.ComponentProps<typeof ChatExport>['messages']): string {
  return renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(ChatExport, { messages, names })));
}

test('the menu offers the export once there is something to export', () => {
  assert.equal(render([]), '');
  assert.match(render([{ id: '1', senderId: 'x', own: true, ...message('Hi') }]), /Export chat/);
});

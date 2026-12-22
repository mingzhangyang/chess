import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultPieces } from 'react-chessboard';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { BoardAppearanceSettings } from '../../src/components/BoardAppearanceSettings';
import { modernPieces } from '../../src/components/ModernPieces';
import { readBoardAppearance } from '../../src/hooks/useBoardAppearance';

test('board preferences validate each field independently and tolerate blocked storage', () => {
  const read = (value: string) => readBoardAppearance({ getItem: () => value });
  assert.deepEqual(read('{"palette":"walnut","pieces":"modern"}'), { palette: 'walnut', pieces: 'modern' });
  assert.deepEqual(read('{"palette":"slate","pieces":"constructor"}'), { palette: 'slate', pieces: 'classic' });
  assert.deepEqual(read('{"palette":"old","pieces":"modern"}'), { palette: 'green', pieces: 'modern' });
  const defaults = { palette: 'green', pieces: 'classic' };
  assert.deepEqual(read('null'), defaults);
  assert.deepEqual(read('{'), defaults);
  assert.deepEqual(readBoardAppearance({ getItem() { throw new Error('blocked'); } }), defaults);
});

test('both sets cover all pieces and the modern pieces have distinct vector artwork', () => {
  assert.deepEqual(Object.keys(modernPieces).sort(), Object.keys(defaultPieces).sort());
  const svg = Object.values(modernPieces).map(Piece => renderToStaticMarkup(React.createElement(Piece)));
  assert.equal(new Set(svg).size, 12);
  for (const piece of svg) assert.match(piece, /^<svg.*<path/);
});

test('board and piece options have separate labeled groups with one selection each', () => {
  const html = renderToStaticMarkup(React.createElement(I18nProvider, { children: React.createElement(BoardAppearanceSettings) }));
  assert.match(html, /<legend[^>]*>Board color/);
  assert.match(html, /<legend[^>]*>Pieces/);
  assert.equal(html.match(/aria-pressed="true"/g)?.length, 2);
  assert.equal(html.match(/aria-pressed="false"/g)?.length, 3);
});

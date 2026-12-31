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
  // Saved before there was a choice of view and material.
  assert.deepEqual(read('{"palette":"walnut","pieces":"modern"}'), { palette: 'walnut', pieces: 'modern', view: 'flat', material: 'ivory' });
  assert.deepEqual(read('{"palette":"slate","pieces":"constructor","view":"tilted","material":"jade"}'), { palette: 'slate', pieces: 'classic', view: 'tilted', material: 'jade' });
  assert.deepEqual(read('{"palette":"old","pieces":"modern","view":"3d","material":"plastic"}'), { palette: 'green', pieces: 'modern', view: 'flat', material: 'ivory' });
  const defaults = { palette: 'green', pieces: 'classic', view: 'flat', material: 'ivory' };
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

test('view, board and piece options have separate labeled groups with one selection each', () => {
  const html = renderToStaticMarkup(React.createElement(I18nProvider, { children: React.createElement(BoardAppearanceSettings) }));
  assert.match(html, /<legend[^>]*>View/);
  assert.match(html, /<legend[^>]*>Board color/);
  assert.match(html, /<legend[^>]*>Pieces/);
  assert.equal(html.match(/aria-pressed="true"/g)?.length, 3);
  assert.equal(html.match(/aria-pressed="false"/g)?.length, 4);
});

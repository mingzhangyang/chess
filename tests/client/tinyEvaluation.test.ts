import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import evaluate from '../../research/tiny-eval/tinyEvaluation.mjs';
import { SearchPosition } from '../../src/utils/chess-ai/searchPosition';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const POSITIONS = [
  START,
  'r1bqk2r/ppp2ppp/2n2n2/2bpp3/4P3/2PP1N2/PP2BPPP/RNBQK2R w KQkq - 0 6',
  'r2q1rk1/1b2bppp/p1n1pn2/1p6/3P4/1BN2N2/PP2QPPP/R1BR2K1 b - - 3 13',
  '8/5pk1/6p1/3P3p/7P/5KP1/8/8 w - - 0 40',
  '6k1/P4ppp/8/8/8/8/5PPP/r5K1 b - - 0 30',
];
const score = (fen: string): number => evaluate(new SearchPosition(fen).squares);

/** The same position with the colors swapped, or with the files reversed. */
const swapColors = (fen: string): string => fen.split(' ')[0].split('/').reverse().join('/')
  .replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())) + ' w - - 0 1';
const mirrorFiles = (fen: string): string => fen.split(' ')[0].split('/').map((row) => [...row].reverse().join('')).join('/') + ' w - - 0 1';

test('the tiny evaluation, weights included, fits in 512 bytes', () => {
  const source = readFileSync('research/tiny-eval/tinyEvaluation.mjs');
  assert.ok(source.length <= 512, `${source.length} bytes`);
  assert.doesNotMatch(source.toString(), /import|require/, 'nothing may be stored elsewhere');
});

test('the tiny evaluation treats both colors and both wings alike', () => {
  assert.equal(score(START) + 0, 0);
  for (const fen of POSITIONS) {
    assert.ok(Math.abs(score(swapColors(fen)) + score(fen)) < 1e-6, fen);
    assert.ok(Math.abs(score(mirrorFiles(fen)) - score(fen)) < 1e-6, fen);
  }
});

test('the tiny evaluation knows what a missing piece costs, in centipawns', () => {
  const without = (square: string) => score(START.replace('RNBQKBNR', square));
  const [knight, rook, queen] = [without('RNBQKB1R'), without('RNBQKBN1'), without('RNB1KBNR')];
  assert.ok(knight < -200 && knight > -500, `knight ${knight}`);
  assert.ok(rook < knight && rook > -800, `rook ${rook}`);
  assert.ok(queen < rook - 200, `queen ${queen}`);
});

test('the tiny evaluation prefers advanced passed pawns and active rooks', () => {
  assert.ok(score('6k1/P4ppp/8/8/8/8/5PPP/6K1 w - - 0 1') > score('6k1/5ppp/8/8/8/P7/5PPP/6K1 w - - 0 1') + 100);
  assert.ok(score('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1') > score('6k1/5ppp/8/8/8/6P1/5P1P/6KR w - - 0 1'));
});

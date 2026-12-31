import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { PIECE_SQUARE_EG, PIECE_SQUARE_MG } from '../../src/utils/chess-ai/evaluationTables';
import {
  DEFAULT_KERNEL_EVAL_WEIGHTS, flattenWeights, pieceSquareTables, unflattenWeights, WEIGHT_COUNT, WEIGHT_FIELDS, WEIGHT_OFFSETS,
  type KernelEvalWeights,
} from '../../src/utils/chess-ai/independent/kernelEvalWeights';
import { KernelEvaluator } from '../../src/utils/chess-ai/independent/kernelEvaluation';
import { MAX_MOVES } from '../../src/utils/chess-ai/independent/moveCode';
import { SearchPosition } from '../../src/utils/chess-ai/searchPosition';

const withChange = (change: (v: Float64Array) => void): KernelEvalWeights => {
  const vector = flattenWeights(DEFAULT_KERNEL_EVAL_WEIGHTS);
  change(vector);
  return unflattenWeights(vector);
};

test('the default weights give the shared piece-square tables themselves', () => {
  const tables = pieceSquareTables(DEFAULT_KERNEL_EVAL_WEIGHTS);
  assert.equal(tables.mg, PIECE_SQUARE_MG);
  assert.equal(tables.eg, PIECE_SQUARE_EG);
  // A rebuilt copy of the defaults is recognised too.
  const copy = pieceSquareTables(unflattenWeights(flattenWeights(DEFAULT_KERNEL_EVAL_WEIGHTS)));
  assert.equal(copy.mg, PIECE_SQUARE_MG);
});

test('the flat view round-trips and its fields do not overlap', () => {
  const vector = flattenWeights(DEFAULT_KERNEL_EVAL_WEIGHTS);
  assert.equal(vector.length, WEIGHT_COUNT);
  assert.deepEqual(flattenWeights(unflattenWeights(vector)), vector);
  const offsets = WEIGHT_FIELDS.map((f) => WEIGHT_OFFSETS[f.name]);
  for (let i = 1; i < offsets.length; i += 1) assert.equal(offsets[i], offsets[i - 1] + WEIGHT_FIELDS[i - 1].length);
  assert.equal(vector[WEIGHT_OFFSETS.materialMg + 5], 1100);
  assert.equal(vector[WEIGHT_OFFSETS.pstEg + 6 * 64 + 27], DEFAULT_KERNEL_EVAL_WEIGHTS.pstEg[6][27]);
  assert.equal(vector[WEIGHT_OFFSETS.tempo], 10);
});

test('material and piece-square weights must be integers', () => {
  assert.throws(() => pieceSquareTables(withChange((v) => { v[WEIGHT_OFFSETS.materialMg + 1] = 100.5; })), /integers/);
});

test('a position switched to other piece-square tables keeps exact sums through make and undo', () => {
  const weights = withChange((v) => {
    v[WEIGHT_OFFSETS.materialMg + 2] += 7;
    for (let i = 0; i < 64; i += 1) v[WEIGHT_OFFSETS.pstEg + 1 * 64 + i] += i % 5;
  });
  const tables = pieceSquareTables(weights);
  assert.notEqual(tables.mg, PIECE_SQUARE_MG);
  const fresh = (fen: string) => { const p = new SearchPosition(fen); p.usePieceSquareTables(tables.mg, tables.eg); return p; };
  const game = new Chess();
  const position = fresh(game.fen());
  let seed = 7;
  const random = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const buffer = new Int32Array(MAX_MOVES);
  for (let ply = 0; ply < 80; ply += 1) {
    const count = position.generateMoveCodes(buffer);
    if (count === 0) break;
    position.makeMoveCode(buffer[random(count)]);
    const rebuilt = fresh(position.toFen({ rawEnPassant: true }));
    assert.equal(position.pieceSquareMg, rebuilt.pieceSquareMg);
    assert.equal(position.pieceSquareEg, rebuilt.pieceSquareEg);
  }
  const deep = position.pieceSquareMg;
  while (position.ply > 0) position.undo();
  assert.equal(position.pieceSquareMg, fresh(game.fen()).pieceSquareMg);
  assert.notEqual(deep, 0);
  // Switching tables mid-line would leave stale sums in the undo frames.
  position.makeMoveCode(buffer[0]);
  assert.throws(() => position.usePieceSquareTables(PIECE_SQUARE_MG, PIECE_SQUARE_EG), /root/);
});

test('changed weights change the kernel evaluation in the expected direction', () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  const base = new KernelEvaluator('balanced').evaluate(new SearchPosition(fen), 'w');
  // Ten more tempo for the side to move.
  const tempo = new KernelEvaluator('balanced', 12, withChange((v) => { v[WEIGHT_OFFSETS.tempo] += 10; }));
  assert.equal(tempo.evaluate(new SearchPosition(fen), 'w'), base + 10);
  // A knight worth 24 more in both phases, on a board where only white has one.
  const knights = new KernelEvaluator('balanced', 12, withChange((v) => { v[WEIGHT_OFFSETS.materialMg + 2] += 24; v[WEIGHT_OFFSETS.materialEg + 2] += 24; }));
  const unbalanced = '4k3/8/8/8/8/8/8/1N2K3 w - - 0 1';
  const plain = new KernelEvaluator('balanced').evaluate(new SearchPosition(unbalanced), 'w');
  assert.equal(knights.evaluate(new SearchPosition(unbalanced), 'w'), plain + 24);
  assert.equal(knights.evaluate(new SearchPosition(unbalanced), 'b'), -(plain + 24));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { createIndependentPosition, searchForComparison } from '../../src/utils/chess-ai/independentSearch';
import type { SearchPosition } from '../../src/utils/chess-ai/searchPosition';
import { describeGameResult, isThreefoldRepetition } from '../../src/utils/gameResult';

const START = new Chess().fen();
const CYCLE = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
const play = (ucis: readonly string[], start = START): Chess => {
  const game = new Chess(start);
  for (const uci of ucis) game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
  return game;
};

test('search boundary verifies history and preserves unknown repetition', () => {
  const twice = [...CYCLE, ...CYCLE];
  assert.equal(createIndependentPosition({ fen: play(twice).fen(), history: twice, difficulty: 'expert' }).repetitionStatus, 'threefold');
  const truncated = { fen: play(CYCLE).fen(), historyStartFen: START, history: CYCLE, historyTruncated: true, difficulty: 'expert' };
  assert.equal(createIndependentPosition(truncated).repetitionStatus, 'unknown');
  assert.throws(() => createIndependentPosition({ fen: START, history: ['e2e5'], difficulty: 'expert' }), /history/i);
  assert.throws(() => createIndependentPosition({ fen: START, history: ['e2e4'], difficulty: 'expert' }), /FEN/i);
});

test('incomplete history remains unknown until three occurrences are actually observed', () => {
  const twice = [...CYCLE, ...CYCLE];
  const input = { fen: play(twice).fen(), historyStartFen: START, history: twice, historyTruncated: true, difficulty: 'expert' };
  assert.equal(createIndependentPosition(input).repetitionStatus, 'threefold');
  assert.equal(searchForComparison({ input, maxDepth: 1 }).move, null);
  assert.equal(createIndependentPosition({ fen: START, difficulty: 'expert' }).repetitionStatus, 'unknown');
});

test('custom starting FEN without an explicit completeness claim stays unknown', () => {
  const fen = '4k3/8/8/8/8/8/4R3/4K3 w - - 12 7';
  const input = { fen, historyStartFen: fen, history: [], difficulty: 'expert' };
  assert.equal(createIndependentPosition(input).repetitionStatus, 'unknown');
  assert.equal(createIndependentPosition({ ...input, historyTruncated: false }).repetitionStatus, 'not-threefold');
});

test('pinned en-passant history: application and engine agree on the threefold draw', () => {
  const start = '4r1k1/3p4/8/4P3/8/8/8/4K3 b - - 0 1';
  const history = ['d7d5', 'e1f1', 'g8h8', 'f1e1', 'h8g8', 'e1f1', 'g8h8', 'f1e1', 'h8g8'];
  const game = play(history, start);
  const input = { fen: game.fen(), history, historyStartFen: start, difficulty: 'expert' };
  assert.equal(createIndependentPosition(input).repetitionStatus, 'threefold');
  // chess.js alone still misses it; the application's rules do not.
  assert.equal(game.isThreefoldRepetition(), false);
  assert.equal(isThreefoldRepetition(game), true);
  assert.equal(describeGameResult(game, null)?.reason, 'threefold');
  assert.equal(searchForComparison({ input, maxDepth: 1 }).move, null);
});

test('aborted and thrown searches restore all state and do not affect the next search', () => {
  let p: SearchPosition | undefined; let checks = 0;
  const input = { fen: 'start', history: [], difficulty: 'expert' };
  const atRoot = () => assert.deepEqual([p!.toFen(), p!.ply, p!.repetitionCount, p!.repetitionStatus], [START, 0, 1, 'not-threefold']);
  const interrupted = searchForComparison({ input, maxDepth: 8, onPosition: (position) => { p = position; }, shouldAbort: () => ++checks > 45 });
  assert.ok(interrupted.diagnostics.searchAborted);
  assert.ok(interrupted.completedDepth >= 1 && interrupted.move);
  atRoot();
  const stable = searchForComparison({ input, maxDepth: 2 });
  const repeat = searchForComparison({ input, maxDepth: 2 });
  assert.deepEqual([stable.uci, stable.score, stable.diagnostics.nodes], [repeat.uci, repeat.score, repeat.diagnostics.nodes]);
  assert.throws(() => searchForComparison({ input, maxDepth: 4, onPosition: (position) => {
    p = position;
    const original = position.generateMoveCodes.bind(position);
    position.generateMoveCodes = (...args) => { if (position.ply >= 2) throw new Error('injected'); return original(...args); };
  } }), /injected/);
  atRoot();
});

test('a full search prunes by null moves without contaminating the real history', () => {
  let position: SearchPosition | undefined;
  const result = searchForComparison({ input: { fen: 'start', history: [], difficulty: 'expert' },
    maxDepth: 5, timeLimitMs: 20_000, onPosition: (p) => { position = p; } });
  assert.equal(result.completedDepth, 5);
  assert.ok(result.diagnostics.nullMoveAttempts > 0);
  assert.deepEqual([position!.ply, position!.repetitionCount, position!.repetitionStatus], [0, 1, 'not-threefold']);
});

test('the search finds mate, queen capture, promotion, en passant and rook capture', () => {
  for (const [fen, expected] of [
    ['7k/5Q2/6K1/8/8/8/8/8 w - - 0 1', 'Qe8#'],
    ['4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1', 'exd5'],
    ['6k1/4P3/8/8/8/K7/8/8 w - - 0 1', 'e8=Q+'],
    ['6k1/8/8/3pP3/4K3/8/8/8 w - d6 0 2', 'exd6'],
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'Rxa8+'],
  ]) {
    const input = { fen, historyStartFen: fen, history: [], historyTruncated: false, difficulty: 'expert' };
    assert.equal(searchForComparison({ input, maxDepth: 3, timeLimitMs: 20_000 }).move, expected, fen);
  }
});

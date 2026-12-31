/**
 * Mechanics of the phase 16 search features (research/search-position-phase16.md).
 * Matches decide their strength; these tests check that each one does what it says.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { resolveAiTuning } from '../../src/utils/chessAI';
import { resetSearchCounters, searchState } from '../../src/utils/chess-ai/chessAISearchDiagnostics';
import { createIndependentPosition, searchForComparison } from '../../src/utils/chess-ai/independentSearch';
import { positionKeyHigh, positionKeyLow } from '../../src/utils/chess-ai/independent/kernelTranspositionTable';
import { CORRECTION_LIMIT, CorrectionHistory } from '../../src/utils/chess-ai/independent/correctionHistory';
import { HISTORY_LIMIT, QuietHistory, QuietHistoryTables } from '../../src/utils/chess-ai/independent/quietHistory';
import { ALL_FEATURES, createHistoryTables, KERNEL_FEATURES, MATE_SCORE, PHASE_11_FEATURES, runKernelSearch, type KernelFeatures } from '../../src/utils/chess-ai/independent/kernelSearch';
import { encodeMove, MAX_MOVES } from '../../src/utils/chess-ai/independent/moveCode';
import { SearchPosition, squareFromAlgebraic } from '../../src/utils/chess-ai/searchPosition';
import type { EngineAdapterComputeInput } from '../../src/workers/engineAdapter';
import { selfPlayHistoryPositions } from './fixtures/selfPlayHistory';

const START = new Chess().fen();
const fromUci = (moves: string[]) => SearchPosition.fromHistory(START, moves.map((u) => ({
  from: squareFromAlgebraic(u.slice(0, 2)), to: squareFromAlgebraic(u.slice(2, 4)) })), { historyComplete: true });
const keyOf = (position: SearchPosition) => [positionKeyLow(position), positionKeyHigh(position)];
const fenInput = (fen: string): EngineAdapterComputeInput => ({ fen, historyStartFen: fen, history: [], historyTruncated: false, difficulty: 'expert' });

test('the position key merges move orders that the history-aware key keeps apart', () => {
  const a = fromUci(['g1f3', 'g8f6', 'b1c3', 'b8c6']);
  const b = fromUci(['b1c3', 'b8c6', 'g1f3', 'g8f6']);
  assert.deepEqual(keyOf(a), keyOf(b));
  assert.notEqual(a.transpositionKeyLow, b.transpositionKeyLow);
  assert.notDeepEqual(keyOf(a), keyOf(fromUci(['g1f3', 'g8f6', 'b1c3', 'b8a6'])));
});

test('the position key separates clocks close to the fifty-move draw only', () => {
  const at = (clock: number) => keyOf(new SearchPosition(`4k3/8/8/8/8/8/4R3/4K3 w - - ${clock} 90`, { historyComplete: true }));
  assert.deepEqual(at(0), at(40));
  assert.notDeepEqual(at(0), at(90));
  assert.notDeepEqual(at(90), at(98));
});

test('quiet history separates colors, and continuation history the previous moves', () => {
  const move = encodeMove(52, 36, 1, 0, 0, 0);
  const other = encodeMove(51, 35, 1, 0, 0, 0);
  const previous = encodeMove(6, 21, 2, 0, 0, 0);
  const history = new QuietHistory(new QuietHistoryTables({ byColor: true, gravity: true, continuation: true }));
  history.enter(1, 0, 0);
  history.update(move, 6, [other], 1);
  const plain = history.score(move);
  assert.ok(plain > 0);
  assert.ok(history.score(other) < 0);
  history.enter(-1, 0, 0);
  assert.equal(history.score(move), 0, 'the other color learnt nothing');

  history.enter(1, previous, 0);
  assert.equal(history.score(move), plain, 'no continuation yet');
  history.update(move, 6, [], 0);
  const withContext = history.score(move);
  history.enter(1, 0, 0);
  assert.ok(withContext > history.score(move), 'the reply bonus applies only after that move');
});

test('gravity keeps history bounded and lets a contradicted move recover', () => {
  const move = encodeMove(52, 36, 1, 0, 0, 0);
  const history = new QuietHistory(new QuietHistoryTables({ byColor: true, gravity: true, continuation: false }));
  history.enter(1, 0, 0);
  for (let i = 0; i < 1000; i += 1) history.update(move, 12, [], 0);
  const top = history.score(move);
  assert.ok(top <= HISTORY_LIMIT && top > HISTORY_LIMIT / 2, `${top}`);
  const reply = encodeMove(51, 35, 1, 0, 0, 0);
  for (let i = 0; i < 1000; i += 1) history.update(reply, 12, [move], 1);
  assert.ok(history.score(move) >= -HISTORY_LIMIT && history.score(move) < -HISTORY_LIMIT / 2);
});

const FLAGS: Array<keyof KernelFeatures> = ['positionKey', 'colorHistory', 'gravityHistory', 'continuationHistory', 'historyLmr',
  'correctionHistory', 'singularExtension', 'adaptiveNullMove', 'reverseFutility', 'latePruning', 'seePruning', 'quiescenceTable',
  'widerLmr', 'repetitionDraw', 'keepTableMove'];

test('each feature changes the tree and completes the depth', () => {
  const history = selfPlayHistoryPositions([40, 80]);
  for (const flag of FLAGS) {
    let changed = false;
    for (const [input, depth] of [[history.get(40)!, 7], [history.get(80)!, 9]] as const) {
      const run = (on: boolean) => searchForComparison({ backend: 'independent', input, maxDepth: depth, timeLimitMs: 60_000,
        kernelFeatures: { ...ALL_FEATURES, [flag]: on } });
      const [without, withFlag] = [run(false), run(true)];
      assert.equal(withFlag.completedDepth, depth, flag);
      assert.ok(withFlag.move, flag);
      if (withFlag.diagnostics.nodes !== without.diagnostics.nodes) changed = true;
    }
    assert.ok(changed, `${flag} changes the tree`);
  }
});

test('the position key shrinks the tree at a fixed depth', () => {
  const input = fenInput('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1');
  const nodes = (positionKey: boolean) => searchForComparison({ backend: 'independent', input, maxDepth: 10, timeLimitMs: 60_000,
    kernelFeatures: { ...PHASE_11_FEATURES, positionKey } }).diagnostics.nodes;
  const [without, withKey] = [nodes(false), nodes(true)];
  assert.ok(withKey < without, `${withKey} vs ${without}`);
});

test('with the position key a draw by repetition is still seen', () => {
  // White is lost and one move from the third occurrence of a position.
  const cycle = ['e1d1', 'g8h8', 'd1e1', 'h8g8'];
  const fen = '6k1/8/8/8/8/8/qr6/4K3 w - - 0 1';
  const position = SearchPosition.fromHistory(fen, [...cycle, ...cycle.slice(0, 2)].map((u) => ({
    from: squareFromAlgebraic(u.slice(0, 2)), to: squareFromAlgebraic(u.slice(2, 4)) })), { historyComplete: true });
  assert.equal(position.repetitionCount, 2);
  const input: EngineAdapterComputeInput = { fen: position.toFen(), historyStartFen: fen, history: [...cycle, ...cycle.slice(0, 2)],
    historyTruncated: false, difficulty: 'expert' };
  const result = searchForComparison({ backend: 'independent', input, maxDepth: 4, timeLimitMs: 60_000,
    kernelFeatures: { ...KERNEL_FEATURES, positionKey: true } });
  assert.ok(result.score !== null && Math.abs(result.score) < MATE_SCORE);
  assert.equal(result.completedDepth, 4);
});

test('history carries over between searches only with persistentHistory', () => {
  const input = selfPlayHistoryPositions([40]).get(40)!;
  const nodesOfTwo = (persistentHistory: boolean) => {
    const features = { ...ALL_FEATURES, persistentHistory };
    const history = createHistoryTables(features);
    return [1, 2].map(() => {
      const position = createIndependentPosition(input);
      const buffer = new Int32Array(MAX_MOVES);
      const moves = Array.from(buffer.subarray(0, position.generateMoveCodes(buffer)));
      resetSearchCounters(); searchState.searchAborted = false;
      runKernelSearch(position, moves, { color: position.turn, tuning: resolveAiTuning({ openingBookEnabled: false }), difficulty: 'expert',
        maxDepth: 6, openingPhase: false, previousOwnMove: null, firstDepthDeadline: Infinity, softDeadline: Infinity,
        hardDeadline: Infinity, history, features });
      return searchState.nodeCount;
    });
  };
  const [first, second] = nodesOfTwo(true);
  assert.notEqual(first, second, 'the second search starts with the first one\'s history');
  const [fresh, again] = nodesOfTwo(false);
  assert.equal(fresh, again);
  assert.equal(fresh, first);
});

test('correction history moves towards the observed error, per pawn structure and side to move', () => {
  const position = fromUci(['e2e4', 'e7e5']);
  const corrections = new CorrectionHistory();
  assert.equal(corrections.offset(position), 0);
  for (let i = 0; i < 200; i += 1) corrections.update(position, 40, 8);
  assert.ok(corrections.offset(position) > 10 && corrections.offset(position) <= 40, `${corrections.offset(position)}`);
  assert.equal(corrections.offset(fromUci(['e2e4', 'd7d5'])), 0);
  assert.equal(corrections.offset(fromUci(['e2e4', 'e7e5', 'g1f3'])), 0, 'the other side to move');
  assert.ok(corrections.offset(fromUci(['e2e4', 'e7e5', 'g1f3', 'b8c6'])) > 10, 'the pieces do not matter');
  for (let i = 0; i < 2000; i += 1) corrections.update(position, -5000, 16);
  assert.ok(corrections.offset(position) >= -CORRECTION_LIMIT);
});

test('singular tests and stalemate-aware pruning keep forced mates and stalemates', () => {
  const on = { ...KERNEL_FEATURES, positionKey: true, singularExtension: true, reverseFutility: true, latePruning: true,
    seePruning: true, quiescenceTable: true, adaptiveNullMove: true, symmetricPruning: true };
  const search = (fen: string, maxDepth: number) => searchForComparison({ backend: 'independent', input: fenInput(fen), maxDepth, timeLimitMs: 60_000, kernelFeatures: on });
  // Mate in one, in two and in four (queen against a bare king).
  assert.ok(search('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 7).score! >= MATE_SCORE - 1000);
  assert.ok(search('6k1/5p1p/6p1/8/8/8/1Q3PPP/1R4K1 w - - 0 1', 9).score! >= MATE_SCORE - 1000);
  // Taking the pawn or shuffling the queen to the wrong square is stalemate; the queen side must still win.
  const winning = search('7k/8/5K2/8/8/8/8/6Q1 w - - 0 1', 7);
  assert.ok(winning.score! >= MATE_SCORE - 1000, `${winning.uci} ${winning.score}`);
});

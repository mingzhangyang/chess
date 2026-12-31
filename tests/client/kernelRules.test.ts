/**
 * The rules of the kernel's nodes and root that its fixed trees
 * (kernelGolden.test.ts) would only show indirectly: draws and mates, what
 * may not be pruned, and how the root scores its moves.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { DEFAULT_AI_TUNING, type AiTuning } from '../../src/utils/chess-ai/chessAITuning';
import { resetSearchCounters, searchState } from '../../src/utils/chess-ai/chessAISearchDiagnostics';
import { setSearchDeadline } from '../../src/utils/chess-ai/chessAISearchTiming';
import {
  backtrackPenalty, Kernel, KERNEL_FEATURES, MATE_SCORE, runKernelSearch, type KernelFeatures, type PreviousOwnMove,
} from '../../src/utils/chess-ai/independent/kernelSearch';
import { KernelTranspositionTable } from '../../src/utils/chess-ai/independent/kernelTranspositionTable';
import { MAX_MOVES, moveCodeToUci } from '../../src/utils/chess-ai/independent/moveCode';
import { SearchPosition, squareFromAlgebraic } from '../../src/utils/chess-ai/searchPosition';

const START = new Chess().fen();
const MIDDLEGAME = 'r2q1rk1/1b2bppp/p2ppn2/1p6/3NP3/1BN1B3/PPP2PPP/R2Q1RK1 w - - 0 11';
/** White has only a knight against queen and rook, and no legal move. */
const STALEMATE = '4k2r/8/8/8/6p1/1q3pP1/5P2/K6N w - - 0 1';
/** What a draw is worth to a side that is far behind. */
const WELCOME_DRAW = 20;

const kernelAt = (fen: string, color?: 'w' | 'b', features: Partial<KernelFeatures> = {}) => {
  const position = new SearchPosition(fen, { historyComplete: true });
  const own = color ?? position.turn;
  const kernel = new Kernel(position, own, DEFAULT_AI_TUNING, new KernelTranspositionTable(10), { ...KERNEL_FEATURES, ...features });
  resetSearchCounters();
  searchState.searchAborted = false;
  setSearchDeadline(Infinity);
  const isMax = position.turn === own;
  return {
    position,
    staticEval: kernel.staticEvaluation(),
    minimax: (depth: number, alpha = -Infinity, beta = Infinity) => kernel.minimax(depth, alpha, beta, isMax, 0, true, undefined, undefined, 0),
    quiescence: (alpha = -Infinity, beta = Infinity) => kernel.quiescence(alpha, beta, isMax, 0),
  };
};

// --- Nodes ---

test('checkmate counts before the fifty-move draw', () => {
  const mate = '7k/6Q1/5K2/8/8/8/8/8 b - - 100 1';
  for (const [color, score] of [['b', -MATE_SCORE], ['w', MATE_SCORE]] as const) {
    assert.equal(kernelAt(mate, color).minimax(2), score);
    assert.equal(kernelAt(mate, color).quiescence(), score);
  }
});

test('stalemate, too little material and the fifty-move rule are draws', () => {
  for (const fen of ['7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', '4k3/8/8/8/8/8/8/3BK3 b - - 0 1', '4k3/8/8/8/8/8/8/R3K3 b - - 100 1']) {
    const { minimax, quiescence, staticEval } = kernelAt(fen);
    const draw = staticEval < -200 ? WELCOME_DRAW : -5;
    assert.equal(minimax(2), draw, fen);
    assert.equal(quiescence(), draw, fen);
  }
});

test('neither null-move nor reverse futility pruning replaces a stalemate with a score', () => {
  // Every pruning by the static evaluation would fail high in this window.
  for (const depth of [1, 2, 3, 6]) assert.equal(kernelAt(STALEMATE).minimax(depth, -10_000, -9_999), WELCOME_DRAW, `depth ${depth}`);
  assert.equal(searchState.rfpPruneCount + searchState.nullMoveCutCount, 0);
  assert.equal(kernelAt(STALEMATE).quiescence(), WELCOME_DRAW);
  // With legal moves the same window is pruned.
  kernelAt(START).minimax(2, -10_000, -9_999);
  assert.ok(searchState.rfpPruneCount > 0);
});

test('no null move is tried when it could reach the fifty-move draw', () => {
  const attempts = (clock: number) => {
    kernelAt(MIDDLEGAME.replace(' 0 11', ` ${clock} 60`), 'w', { reverseFutility: false }).minimax(3, -10_000, -9_999);
    return searchState.nullMoveAttemptCount;
  };
  assert.ok(attempts(12) > 0);
  assert.equal(attempts(98), 0);
});

test('a null move does not count towards the fifty-move draw', () => {
  const position = new SearchPosition(START.replace(' 0 1', ' 97 1'), { historyComplete: true });
  const play = (from: string, to: string) => position.makeMove({ from: squareFromAlgebraic(from), to: squareFromAlgebraic(to) });
  position.makeNullMove();
  play('g8', 'f6');
  play('g1', 'f3');
  assert.deepEqual([position.halfmoveClock, position.drawHalfmoveClock], [100, 99]);
  play('b8', 'c6');
  assert.equal(position.drawHalfmoveClock, 100);
  position.restore(0);
  assert.deepEqual([position.toFen(), position.repetitionCount], [START.replace(' 0 1', ' 97 1'), 1]);
});

test('en passant is searched where quiet moves are pruned', () => {
  const { position, staticEval, minimax } = kernelAt('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
  const searched: string[] = [];
  const makeMove = position.makeMoveCode.bind(position);
  position.makeMoveCode = (move) => { if (position.ply === 0) searched.push(moveCodeToUci(move)); makeMove(move); };
  minimax(1, staticEval + 5_000, staticEval + 5_001);
  assert.ok(searchState.fpPruneCount + searchState.lmpPruneCount > 0, 'quiet moves were pruned');
  assert.ok(searched.includes('e5d6'), searched.join(' '));
});

test('quiescence searches every evasion instead of standing pat in check', () => {
  // The knight forks king and rook: whatever White plays, ...Nxa1 follows.
  const forked = kernelAt('4k3/7p/8/8/8/8/2n4P/R3K3 w - - 0 1');
  assert.ok(forked.quiescence() < forked.staticEval - 400);
  // The only moves are quiet king moves.
  const quiet = kernelAt('4r1k1/8/8/8/8/8/8/4K3 w - - 0 1');
  assert.ok(Number.isFinite(quiet.quiescence()));
  assert.ok(searchState.qNodeCount > 1);
});

test('quiescence takes what is free, looks at even trades and leaves losing captures', () => {
  const winning = kernelAt('4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1');
  assert.ok(winning.quiescence() > winning.staticEval + 600);
  kernelAt('4k3/1p6/2b5/8/4B3/8/8/4K3 w - - 0 1').quiescence();
  assert.ok(searchState.qNodeCount > 1, 'Bxc6 bxc6 is searched');
  const losing = kernelAt('4k3/8/4p3/3p4/8/8/8/3QK3 w - - 0 1');
  assert.equal(losing.quiescence(), losing.staticEval, 'Qxd5 exd5 is not played');
});

test('delta pruning does not skip a mating capture', () => {
  // Kxb7 is illegal: the king on c7 protects b7.
  const fen = 'k7/1pK5/8/8/8/8/8/1Q6 w - - 0 1';
  for (const [color, sign] of [['w', 1], ['b', -1]] as const) {
    const { position, staticEval, quiescence } = kernelAt(fen, color);
    // The pawn alone cannot bring the score into this window.
    const bound = staticEval + sign * 400;
    assert.equal(sign > 0 ? quiescence(bound) : quiescence(-Infinity, bound), sign * (MATE_SCORE - 1), color);
    assert.equal(position.toFen(), fen);
  }
});

test('quiescence stops when the time is up', () => {
  const { quiescence } = kernelAt(START);
  setSearchDeadline(performance.now() - 1);
  try {
    // The clock is read once in a while.
    for (let i = 0; i < 10_000 && !searchState.searchAborted; i += 1) quiescence();
    assert.equal(searchState.searchAborted, true);
    assert.equal(quiescence(), 0);
  } finally {
    setSearchDeadline(Infinity);
    searchState.searchAborted = false;
  }
});

// --- The root ---

type Window = [number, number];
type RootOptions = { depth?: number; difficulty?: string; tuning?: Partial<AiTuning>; previousOwnMove?: PreviousOwnMove | null; fen?: string };

/** Search one depth at the root with scripted scores: `script` answers for a move and how often it was asked before. */
const searchRoot = (previousScores: Record<string, number>, script: (uci: string, call: number, window: Window) => number,
  { depth = 1, difficulty = 'hard', tuning = {}, previousOwnMove = null, fen = START }: RootOptions = {}) => {
  const position = new SearchPosition(fen, { historyComplete: true });
  const kernel = new Kernel(position, 'w', { ...DEFAULT_AI_TUNING, ...tuning }, new KernelTranspositionTable(0));
  searchState.searchAborted = false;
  const windows: Record<string, Window[]> = {};
  kernel.minimax = (_depth, alpha, beta, _isMax, _ply, _allowNull, _max, _min, move) => {
    const uci = moveCodeToUci(move);
    const calls = (windows[uci] ??= []);
    calls.push([alpha, beta]);
    return script(uci, calls.length, [alpha, beta]);
  };
  const buffer = new Int32Array(MAX_MOVES);
  const codes = Array.from(buffer.subarray(0, position.generateMoveCodes(buffer)));
  const moves = Object.entries(previousScores).map(([uci, rawScore]) => ({ move: codes.find((code) => moveCodeToUci(code) === uci)!, rawScore }));
  try {
    const { completed, scores, partialScores } = kernel.searchRootDepth(moves, depth, difficulty, false, previousOwnMove);
    const named = (values?: number[]) => values && Object.fromEntries(values.map((score, i) => [moveCodeToUci(moves[i].move), score]));
    assert.equal(position.toFen(), fen, 'the board is restored');
    return { completed, scores: named(scores), partialScores: named(partialScores), windows };
  } finally {
    searchState.searchAborted = false;
  }
};
const abort = (): number => { searchState.searchAborted = true; return 0; };
const PREVIOUS = { e2e4: 100, d2d4: 90 };

test('a move that can enter the selection band gets an exact score, others only a bound', () => {
  const search = (score: number, hardBand: number) => {
    const { scores, windows } = searchRoot(PREVIOUS, (uci) => (uci === 'e2e4' ? 100 : score), { tuning: { hardBand } });
    return [scores, windows.d2d4];
  };
  assert.deepEqual(search(95, 6), [{ e2e4: 100, d2d4: 95 }, [[93, 94], [93, Infinity]]]);
  assert.deepEqual(search(95, 5), [{ e2e4: 100, d2d4: 95 }, [[94, 95], [94, Infinity]]], 'the edge belongs to the band');
  assert.deepEqual(search(90, 1), [{ e2e4: 100, d2d4: -Infinity }, [[98, 99]]]);
});

test('expert has no band: only a better move is scored', () => {
  const { scores, windows } = searchRoot(PREVIOUS, (uci) => (uci === 'e2e4' ? 100 : 95), { difficulty: 'expert' });
  assert.deepEqual([scores, windows.d2d4], [{ e2e4: 100, d2d4: -Infinity }, [[100, 101]]]);
});

test('an unstable result at the band edge is settled with an open window', () => {
  const { scores, windows } = searchRoot(PREVIOUS, (uci, call, [alpha, beta]) => (
    uci === 'e2e4' ? 100 : [beta, alpha, 95][call - 1]), { tuning: { hardBand: 6 } });
  assert.deepEqual(scores, { e2e4: 100, d2d4: 95 });
  assert.deepEqual(windows.d2d4, [[93, 94], [93, Infinity], [-Infinity, Infinity]]);
});

test('a score outside the aspiration window is searched again', () => {
  const { completed, scores, windows } = searchRoot({ e2e4: 1000, d2d4: 0 }, (uci) => (uci === 'e2e4' ? 10 : 5), { depth: 2, tuning: { hardBand: 1 } });
  assert.deepEqual([completed, scores], [true, { e2e4: 10, d2d4: -Infinity }]);
  assert.deepEqual(windows.e2e4, [[950, 1050], [-Infinity, 1050]]);
});

test('a depth cut short reports the moves it finished, in the current window only', () => {
  const late = searchRoot({ ...PREVIOUS, g1f3: 80 }, (uci) => (uci === 'g1f3' ? abort() : uci === 'e2e4' ? 100 : 120), { depth: 2 });
  assert.deepEqual([late.completed, late.partialScores], [false, { e2e4: 100, d2d4: 120 }]);
  const early = searchRoot(PREVIOUS, abort, { depth: 2 });
  assert.deepEqual([early.completed, early.partialScores], [false, undefined]);
  // e4 fails high at 150 and is searched again when the time runs out.
  const retried = searchRoot(PREVIOUS, (_uci, call) => (call === 2 ? abort() : 400), { depth: 2 });
  assert.deepEqual([retried.completed, retried.partialScores], [false, undefined]);
});

test('a partial depth replaces the scores of the moves it finished and drops the rest', () => {
  const position = new SearchPosition(START, { historyComplete: true });
  const buffer = new Int32Array(MAX_MOVES);
  const moves = Array.from(buffer.subarray(0, position.generateMoveCodes(buffer)));
  const minimax = Kernel.prototype.minimax;
  let calls = 0;
  // Depth 1 scores every move 0; in depth 2 the time runs out on the third.
  Kernel.prototype.minimax = () => { calls += 1; return calls === moves.length * 2 + 2 ? abort() : 0; };
  try {
    const { rootMoves, completedDepth, partialDepth } = runKernelSearch(position, moves, { color: 'w', tuning: DEFAULT_AI_TUNING, difficulty: 'hard',
      maxDepth: 5, openingPhase: false, previousOwnMove: null, firstDepthDeadline: Infinity, softDeadline: Infinity, hardDeadline: Infinity });
    assert.deepEqual([completedDepth, partialDepth], [1, 2]);
    assert.ok(rootMoves.length === 20 && rootMoves[0].rawScore === 0);
    assert.equal(rootMoves.at(-1)!.rawScore, -Infinity);
  } finally {
    Kernel.prototype.minimax = minimax;
    searchState.searchAborted = false;
  }
});

// White has just played Ng1-f3.
const AFTER_NF3 = 'rnbqkbnr/ppp1pppp/8/3p4/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 2';
const NF3 = { from: squareFromAlgebraic('g1'), to: squareFromAlgebraic('f3'), piece: 2 };
const NG1 = 'f3g1';

test('only the quiet move straight back costs the backtrack penalty', () => {
  const position = new SearchPosition(AFTER_NF3);
  const buffer = new Int32Array(MAX_MOVES);
  const codes = Array.from(buffer.subarray(0, position.generateMoveCodes(buffer)));
  for (const code of codes) {
    assert.equal(backtrackPenalty(code, NF3, DEFAULT_AI_TUNING), moveCodeToUci(code) === NG1 ? DEFAULT_AI_TUNING.backtrackPenalty : 0);
    assert.equal(backtrackPenalty(code, null, DEFAULT_AI_TUNING), 0);
  }
});

test('the root compares moves after the backtrack penalty', () => {
  const options = { fen: AFTER_NF3, previousOwnMove: NF3 };
  const scores = (values: Record<string, number>) => searchRoot(values, (uci) => values[uci], options);
  const band = DEFAULT_AI_TUNING.hardBand;
  const penalty = DEFAULT_AI_TUNING.backtrackPenalty;
  // Ng1 nets 55: d4 leads, Ng1 stays within the band and e4 does not.
  assert.deepEqual(scores({ [NG1]: 100, d2d4: 60, e2e4: 40 }).scores, { d2d4: 60, [NG1]: 100, e2e4: -Infinity });
  // The band of other moves is not widened, and the move back must clear it after its penalty.
  const { windows } = scores({ e2e4: 100, d2d4: 70, [NG1]: 80 });
  assert.deepEqual(windows.d2d4, [[100 - band - 1, 100 - band]]);
  assert.deepEqual(windows[NG1], [[100 - band - 1 + penalty, 100 - band + penalty]]);
  // The best move after penalties is searched first, so a partial depth includes it.
  const partial = searchRoot({ [NG1]: 100, d2d4: 90 }, (uci) => (uci === NG1 ? abort() : 90), options);
  assert.deepEqual(partial.partialScores, { d2d4: 90 });
});

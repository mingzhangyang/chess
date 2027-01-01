/**
 * The TypeScript engine as the worker runs it (TsEngineAdapter): opening
 * books, time limits, the choice among searched moves, and moves that a
 * sensible player must find or avoid.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { getCommittedOpeningMove, getOpeningBookMove, wouldAllowImmediateMate } from '../../src/utils/chess-ai/chessAIOpeningRuntime';
import { getAiHistoryWindow, MAX_REPETITION_HISTORY_LENGTH } from '../../src/utils/chess-ai/chessAIRepetition';
import { createIndependentPosition, searchForComparison } from '../../src/utils/chess-ai/independentSearch';
import { clearKernelSearchTable } from '../../src/utils/chess-ai/independent/kernelEngine';
import {
  DEFAULT_AI_TUNING, getLastSearchDiagnostics, hasStandardOpeningProvenance, pickMoveFromTopBand, resetOpeningState,
  resolveAiTuning, resolveSearchBudgetMs, resolveSearchDeadlinesMs, resolveSearchTimeLimit, type AiTuning,
} from '../../src/utils/chessAI';
import { TsEngineAdapter } from '../../src/workers/tsEngineAdapter';

const adapter = new TsEngineAdapter();
/** The engine's move in `game`, asked for as the page does, from an empty table. */
const bestMove = (game: Chess, difficulty: string, tuning: Partial<AiTuning> = {}, timeLimitMs = 300): string | null => {
  clearKernelSearchTable();
  return adapter.computeBestMove({ fen: game.fen(), ...getAiHistoryWindow(game), difficulty,
    tuning: { openingBookEnabled: false, ...tuning }, timeLimitMs });
};
const play = (...sans: string[]): Chess => {
  const game = new Chess();
  for (const san of sans) game.move(san);
  return game;
};
const withRandom = <T>(random: () => number, run: () => T): T => {
  const original = Math.random;
  Math.random = random;
  resetOpeningState();
  try { return run(); } finally { Math.random = original; resetOpeningState(); }
};
const TOP_MOVE = { hardBand: 1, hardCandidateCap: 1 };

// --- Moves without a search ---

test('hard mode should provide move variety from the starting position', () => {
  const moves = [0.02, 0.38, 0.71, 0.95].map((value) => withRandom(() => value, () => bestMove(new Chess(), 'hard', { openingBookEnabled: true })));
  assert.ok(new Set(moves).size > 1, moves.join(', '));
});

test('hard mode should use opening book in early game', () => {
  assert.equal(withRandom(() => 0, () => bestMove(play('e4', 'e5'), 'hard', { openingBookEnabled: true })), 'Nf3');
});

test('a committed line ends when the opponent leaves it or the opening state is reset', () => {
  withRandom(() => 0, () => {
    const book = { openingBookEnabled: true };
    assert.equal(bestMove(new Chess(), 'hard', book), 'e4');
    const deviated = play('e4', 'd5');
    const reply = bestMove(deviated, 'hard', book);
    assert.ok(reply && deviated.moves().includes(reply), `${reply}`);

    assert.equal(bestMove(new Chess(), 'hard', book), 'e4');
    resetOpeningState();
    const next = play('e4', 'e5');
    const move = bestMove(next, 'hard', book);
    assert.ok(move && next.moves().includes(move), `${move}`);
  });
});

test('returns null when the game is already over although legal moves exist', () => {
  for (const game of [
    new Chess('8/8/8/8/8/8/8/K1k5 w - - 0 1'),
    play('Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8'),
  ]) {
    assert.ok(game.isGameOver() && game.moves().length > 0);
    for (const difficulty of ['easy', 'hard', 'expert']) assert.equal(bestMove(game, difficulty), null);
  }
});

test('opening book should only match the exact current move sequence', () => {
  const exact = new Chess();
  ['e4', 'e5', 'Nf3'].forEach((move) => exact.move(move));
  const exactMove = getOpeningBookMove(exact, DEFAULT_AI_TUNING);
  assert.ok(['Nc6', 'Nf6'].includes(exactMove ?? ''), `expected an exact opening reply, got ${exactMove}`);

  const extended = new Chess();
  ['e4', 'e5', 'Nf3', 'd6', 'd4'].forEach((move) => extended.move(move));
  assert.equal(getOpeningBookMove(extended, DEFAULT_AI_TUNING), null);
});

test('general opening book should reject moves that allow an immediate mate', () => {
  const game = new Chess('4k2r/8/8/8/2b4q/8/P4PPP/6K1 w - - 0 1');
  assert.equal(getOpeningBookMove(game, DEFAULT_AI_TUNING, [
    { sequence: [], replies: ['a2a3'] },
  ]), null);
});

test('committed opening runtime rejects a line when an earlier move deviated', () => {
  const game = new Chess();
  game.move('d4');
  game.move('e5');

  assert.equal(getCommittedOpeningMove(game, 'w', 2, {
    name: 'history guard',
    aiColor: 'w',
    moves: ['e2e4', 'e7e5', 'g1f3'],
  }), null);
});

test('committed opening lines should stop when the planned move allows immediate mate', () => {
  const game = new Chess('4k2r/8/8/8/2b4q/8/P4PPP/6K1 w - - 0 1');
  const quietMove = (game.moves({ verbose: true })).find((move) => move.san === 'a3');
  assert.ok(quietMove, 'expected the test position to contain the quiet move a3');
  assert.equal(wouldAllowImmediateMate(game, quietMove), true);
});

test('committed opening runtime applies the mate guard before returning its planned move', () => {
  const game = new Chess('4k2r/8/8/8/2b4q/8/P4PPP/6K1 w - - 0 1');

  assert.equal(getCommittedOpeningMove(game, 'w', 0, {
    name: 'test threat',
    aiColor: 'w',
    moves: ['a2a3'],
  }), null);
});

// --- Tuning, time and the choice among moves ---

test('tuning overrides are merged, clamped and checked', () => {
  assert.deepEqual(resolveAiTuning(), DEFAULT_AI_TUNING);
  assert.deepEqual(resolveAiTuning({ backtrackPenalty: 120, openingBookEnabled: false, openingBookMaxPly: 6.7 }),
    { ...DEFAULT_AI_TUNING, backtrackPenalty: 120, openingBookEnabled: false, openingBookMaxPly: 6 });
  const clamped = resolveAiTuning({ backtrackPenalty: -5, hardBand: 0, hardCandidateCap: 0, mediumNoise: Number.NaN,
    hardOpeningBand: 90, hardOpeningFallbackBand: 10, aiStyle: 'reckless' as AiTuning['aiStyle'] });
  assert.deepEqual([clamped.backtrackPenalty, clamped.hardBand, clamped.hardCandidateCap, clamped.mediumNoise, clamped.hardOpeningFallbackBand, clamped.aiStyle],
    [0, 1, 1, DEFAULT_AI_TUNING.mediumNoise, 90, DEFAULT_AI_TUNING.aiStyle]);
});

test('wcd selection always plays the top-scored move without randomization', () => {
  const scored = [
    { move: 'b', score: 95 },
    { move: 'a', score: 100 },
    { move: 'c', score: 99 },
  ];
  const move = pickMoveFromTopBand(scored, 'wcd', false, DEFAULT_AI_TUNING, () => {
    throw new Error('wcd selection must be deterministic');
  });
  assert.equal(move, 'a');
});

test('TS search gives medium and hard larger default time budgets', () => {
  assert.equal(resolveSearchTimeLimit('medium', undefined), 3000);
  assert.equal(resolveSearchTimeLimit('hard', undefined), 10_000);
  assert.equal(resolveSearchTimeLimit('expert', undefined), 3000);
  assert.equal(resolveSearchTimeLimit('wcd', undefined), 15_000);
});

test('medium and hard default tuning keeps move selection close to the best move', () => {
  assert.equal(DEFAULT_AI_TUNING.mediumBand, 18);
  assert.equal(DEFAULT_AI_TUNING.mediumNoise, 8);
  assert.equal(DEFAULT_AI_TUNING.hardBand, 6);
  assert.equal(DEFAULT_AI_TUNING.hardCandidateCap, 2);
});

test('default TS budgets may overrun to finish the current depth, explicit limits may not', () => {
  assert.deepEqual(resolveSearchDeadlinesMs('medium', undefined), { softMs: 3000, hardMs: 9000 });
  assert.deepEqual(resolveSearchDeadlinesMs('hard', undefined), { softMs: 10_000, hardMs: 30_000 });
  assert.deepEqual(resolveSearchDeadlinesMs('hard', 0), { softMs: 10_000, hardMs: 30_000 });
  assert.deepEqual(resolveSearchDeadlinesMs('hard', 1200), { softMs: 1200, hardMs: 1200 });
});

test('TS search time limits normalize invalid and unbounded requests', () => {
  assert.equal(resolveSearchTimeLimit('medium', undefined), 3000);
  assert.equal(resolveSearchTimeLimit('medium', 0), 3000);
  assert.equal(resolveSearchTimeLimit('medium', -10), 3000);
  assert.equal(resolveSearchTimeLimit('medium', Number.NaN), 3000);
  assert.equal(resolveSearchTimeLimit('medium', Number.POSITIVE_INFINITY), 3000);
  assert.equal(resolveSearchTimeLimit('medium', 0.5), 1);
  assert.equal(resolveSearchTimeLimit('medium', 50_000), 20_000);
});

test('TS search reserves a bounded finalization margin from its time budget', () => {
  assert.equal(resolveSearchBudgetMs(1500), 1475);
  assert.equal(resolveSearchBudgetMs(25), 1);
  assert.equal(resolveSearchBudgetMs(1), 1);
});

// --- The history sent with a request ---

test('opening provenance distinguishes standard history from FEN-only positions', () => {
  assert.equal(hasStandardOpeningProvenance(new Chess()), true);
  assert.equal(
    hasStandardOpeningProvenance(new Chess('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1')),
    false,
  );
});

test('long games keep a bounded, replayable history window after the last irreversible move', () => {
  const game = new Chess();
  for (let i = 0; i < 128; i += 1) {
    game.move('Nf3');
    game.move('Nf6');
    game.move('Ng1');
    game.move('Ng8');
  }
  game.move('e4');
  game.move('Nf6');
  game.move('Nf3');
  game.move('Ng8');

  const window = getAiHistoryWindow(game, 8);
  assert.equal(window.history.length, 3);
  assert.equal(window.historyStartFen, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 257');
  // Only moves up to the last irreversible one (e4) were omitted, and no
  // position before it can occur again: the window is complete for repetition.
  assert.equal(window.historyTruncated, false);

  const replay = new Chess(window.historyStartFen);
  for (const uci of window.history) {
    replay.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] as 'q' | 'r' | 'b' | 'n' | undefined });
  }
  assert.equal(replay.fen(), game.fen());
});

test('a history window is truncated only when positions that can still repeat were omitted', () => {
  const game = new Chess();
  game.move('e4');
  for (let i = 0; i < 3; i += 1) for (const san of ['Nf6', 'Nf3', 'Ng8', 'Ng1']) game.move(san);
  // Twelve reversible moves since e4 do not fit in eight.
  const window = getAiHistoryWindow(game, 8);
  assert.equal(window.history.length, 8);
  assert.equal(window.historyTruncated, true);
  // They fit in twelve: the window starts right after e4.
  const fitting = getAiHistoryWindow(game, 12);
  assert.equal(fitting.history.length, 12);
  assert.equal(fitting.historyStartFen, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  assert.equal(fitting.historyTruncated, false);
  // When the last move is irreversible the window is empty and complete.
  game.move('d6');
  const empty = getAiHistoryWindow(game, 8);
  assert.deepEqual([empty.history, empty.historyStartFen, empty.historyTruncated], [[], game.fen(), false]);
});

test('the default window of a long game gives the engine a complete repetition history', () => {
  const game = new Chess();
  for (let i = 0; i < 128; i += 1) for (const san of ['Nf3', 'Nf6', 'Ng1', 'Ng8']) game.move(san);
  game.move('e4');
  for (const san of ['Nf6', 'Nf3', 'Ng8', 'Ng1', 'Nf6', 'Nf3', 'Ng8']) game.move(san);
  const window = getAiHistoryWindow(game);
  assert.ok(game.history().length > MAX_REPETITION_HISTORY_LENGTH);
  assert.equal(window.historyTruncated, false);
  const position = createIndependentPosition({ fen: game.fen(), ...window, difficulty: 'hard' });
  assert.equal(position.hasCompleteHistory, true);
  // The position after Ng8 occurred twice since e4; one more cycle repeats it a third time.
  assert.equal(position.repetitionStatus, 'not-threefold');
  assert.equal(position.repetitionCount, 2);
  for (const san of ['Ng1', 'Nf6', 'Nf3', 'Ng8']) game.move(san);
  const again = createIndependentPosition({ fen: game.fen(), ...getAiHistoryWindow(game), difficulty: 'hard' });
  assert.equal(again.repetitionStatus, 'threefold');
});

// --- Searched moves ---

test('expert and wcd moves use no randomness', () => {
  withRandom(() => { throw new Error('must be deterministic'); }, () => {
    for (const difficulty of ['expert', 'wcd']) assert.ok(bestMove(new Chess('8/8/8/8/8/8/P7/K1k5 w - - 0 1'), difficulty, {}, 5));
  });
});

test('hard mode should avoid immediate non-capturing backtrack move when alternatives exist', () => {
  // Black has just played Ra8-b8.
  const move = bestMove(play('b4', 'Nc6', 'Bb2', 'Nxb4', 'h3', 'Rb8', 'Nf3'), 'hard');
  assert.ok(move);
  assert.notEqual(move, 'Ra8');
});

test('hard mode should keep taking forced checkmate in one', () => {
  const game = new Chess('7k/5Q2/6K1/8/8/8/8/8 w - - 0 1');
  const move = bestMove(game, 'hard');
  assert.ok(move);
  game.move(move);
  assert.ok(game.isCheckmate(), move);
});

// Regression: the AI used to trade its queen for a minor piece or pawn when
// the time ran out before depth 1 finished, which left the capture order
// ("queen takes anything" first) to choose the move.
const QUEEN_BLUNDERS: Array<[string, string[]]> = [
  // ...Qxd4?? exd4 loses the queen for a knight.
  ['rnbqkb1r/ppp2ppp/5n2/8/3N4/4P3/PPP2PPP/RNBQKB1R b KQkq - 0 5', ['Qxd4']],
  // Qxd5?? / Nxd5?? exd5 drops material to a pawn recapture.
  ['rnbqkbnr/ppp2ppp/4p3/3p4/8/2N5/PPP2PPP/R1BQKBNR w KQkq - 0 4', ['Qxd5', 'Nxd5']],
];

test('the engine does not give up its queen for a defended pawn or minor piece, whatever the time', () => {
  for (const [fen, blunders] of QUEEN_BLUNDERS) for (const difficulty of ['medium', 'hard']) for (const timeLimitMs of [1, 300]) {
    const move = bestMove(new Chess(fen), difficulty, {}, timeLimitMs);
    assert.ok(move && !blunders.includes(move), `${difficulty} ${timeLimitMs} ms: ${move} in ${fen}`);
    const { nodes, qNodes, completedDepth, partialDepth } = getLastSearchDiagnostics();
    assert.ok(completedDepth >= 1 && nodes > 0 && qNodes > 0);
    // At most the depth in progress is cut short.
    assert.ok(partialDepth === 0 || partialDepth === completedDepth + 1, `partial ${partialDepth} after ${completedDepth}`);
  }
});

test('the top move is the expected one in simple positions', () => {
  // To a fixed depth: in drawn endings the move changes with the depth, so a time limit would test the machine.
  const top = (fen: string, tuning: Partial<AiTuning> = TOP_MOVE) =>
    searchForComparison({ input: { fen, difficulty: 'hard', tuning }, maxDepth: 4, timeLimitMs: 60_000 }).move;
  // Rxd5 loses the rook for a pawn: ...Bxd5.
  assert.notEqual(top('2k5/8/8/3p4/4b3/8/3R4/2K5 w - - 0 1'), 'Rxd5');
  assert.equal(top('6k1/4P3/8/8/8/K7/8/8 w - - 0 1'), 'e8=Q+');
  assert.equal(top('7k/8/P7/8/8/7p/8/K7 w - - 0 1'), 'a7', 'a pawn race');
  // The king leaves the corner: no pawn is passed.
  assert.equal(top('8/p7/8/8/8/8/P7/K6k w - - 0 1'), 'Kb2');
  // The pawns in front of the castled king stay.
  const shielded = top('6k1/3q4/8/8/8/8/3Q1PPP/3R1RK1 w - - 0 1', { hardBand: 30, hardCandidateCap: 1 });
  assert.ok(shielded && !['g3', 'h3', 'f3'].includes(shielded), `${shielded}`);
});

for (const [name, fen, plies] of [
  ['queen', '8/8/3k4/8/8/4K3/8/7Q w - - 0 1', 40],
  ['rook', '8/8/8/4k3/8/8/1K6/R7 w - - 0 1', 64],
] as const) {
  test(`the engine mates a lone king with king and ${name}`, () => {
    const game = new Chess(fen);
    while (!game.isGameOver() && game.history().length < plies) {
      const move = adapter.computeBestMove({ fen: game.fen(), ...getAiHistoryWindow(game), difficulty: 'hard', timeLimitMs: 100 });
      assert.ok(move);
      game.move(move);
    }
    assert.ok(game.isCheckmate(), game.history().join(' '));
  });
}

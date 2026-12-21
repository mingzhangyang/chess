import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import { cloneGameWithHistory } from '../../src/utils/cloneGameWithHistory';
import { getFenMoveCounter, getGameStartFen } from '../../src/utils/gameStartFen';
import { prepareSinglePlayerMove } from '../../src/utils/prepareSinglePlayerMove';
import { getAiHistoryWindow } from '../../src/utils/chess-ai/chessAIRepetition';
import { describeGameResult, isGameOver } from '../../src/utils/gameResult';
import { createGameFromInput, resolveTsTuning } from '../../src/workers/tsEngineAdapter';
import { kernelPositionFromInput } from '../../src/utils/chess-ai/independent/kernelEngine';
import { isAiComputeRequest } from '../../src/workers/aiWorkerRuntime';

// Philidor's third-rank defence (Black to move), a rook ending with a custom start.
const ROOK_ENDING = '4k3/7R/1r6/5K2/4P3/8/8/8 b - - 0 1';
const STANDARD = new Chess().fen();

// Black's rook and White's rook shuffle: the start position occurs three times.
const SHUFFLE = ['Ra6', 'Rg7', 'Rb6', 'Rh7'];

const play = (fen: string | undefined, moves: string[]): Chess => {
  const game = fen === undefined ? new Chess() : new Chess(fen);
  for (const move of moves) game.move(move);
  return game;
};

test('the start FEN is undefined for the standard game and the loaded FEN otherwise', () => {
  assert.equal(getGameStartFen(new Chess()), undefined);
  assert.equal(getGameStartFen(play(undefined, ['e4', 'e5'])), undefined);
  assert.equal(getGameStartFen(new Chess(ROOK_ENDING)), ROOK_ENDING);
  const played = play(ROOK_ENDING, ['Ra6', 'Rg7']);
  assert.equal(getGameStartFen(played), ROOK_ENDING);
  played.undo();
  played.undo();
  assert.equal(getGameStartFen(played), ROOK_ENDING);
});

test('cloning keeps a custom start, with and without moves', () => {
  const fresh = cloneGameWithHistory(new Chess(ROOK_ENDING));
  assert.equal(fresh.fen(), ROOK_ENDING);
  assert.equal(getGameStartFen(fresh), ROOK_ENDING);

  const source = play(ROOK_ENDING, ['Ra6', 'Rg7', 'Rb6']);
  const clone = cloneGameWithHistory(source);
  assert.equal(clone.fen(), source.fen());
  assert.deepEqual(clone.history(), ['Ra6', 'Rg7', 'Rb6']);
  assert.equal(getGameStartFen(clone), ROOK_ENDING);
  clone.undo();
  clone.undo();
  clone.undo();
  assert.equal(clone.fen(), ROOK_ENDING, 'undo reaches the custom start, not the standard one');
});

test('a standard game is still cloned from the standard start', () => {
  const clone = cloneGameWithHistory(play(undefined, ['e4', 'e5', 'Nf3']));
  assert.deepEqual(clone.history(), ['e4', 'e5', 'Nf3']);
  assert.equal(getGameStartFen(clone), undefined);
});

test('prepared moves keep the custom start and its repetition history', () => {
  const game = play(ROOK_ENDING, [...SHUFFLE, 'Ra6', 'Rg7', 'Rb6']);
  assert.equal(game.isThreefoldRepetition(), false);
  const prepared = prepareSinglePlayerMove(game, 'g7', 'h7');
  assert.ok(prepared);
  assert.equal(getGameStartFen(prepared.game), ROOK_ENDING);
  assert.equal(prepared.game.isThreefoldRepetition(), true);
});

test('the AI window of a fresh custom start has an empty history and the start FEN', () => {
  const window = getAiHistoryWindow(new Chess(ROOK_ENDING));
  assert.deepEqual(window, { history: [], historyStartFen: ROOK_ENDING, historyTruncated: false });
});

test('the AI window of a standard game carries no start FEN', () => {
  const window = getAiHistoryWindow(play(undefined, ['e4', 'e5']));
  assert.deepEqual(window, { history: ['e2e4', 'e7e5'], historyTruncated: false });
  assert.deepEqual(getAiHistoryWindow(new Chess()), { history: [], historyTruncated: false });
});

test('the AI window of a custom start lists UCI moves from that start', () => {
  const window = getAiHistoryWindow(play(ROOK_ENDING, ['Ra6', 'Rg7']));
  assert.deepEqual(window, { history: ['b6a6', 'h7g7'], historyStartFen: ROOK_ENDING, historyTruncated: false });
});

test('a long custom-start game still reports its own truncation start', () => {
  const moves = Array.from({ length: 6 }, () => SHUFFLE).flat();
  const game = play(ROOK_ENDING, moves);
  const window = getAiHistoryWindow(game, 8);
  assert.equal(window.history.length, 8);
  assert.equal(window.historyTruncated, true);
  assert.equal(window.historyStartFen, game.history({ verbose: true })[moves.length - 8].before);
});

test('worker validation accepts the request a custom-start game produces', () => {
  for (const moves of [[], ['Ra6', 'Rg7']]) {
    const game = play(ROOK_ENDING, moves);
    const window = getAiHistoryWindow(game);
    assert.equal(isAiComputeRequest({
      type: 'compute-best-move',
      requestId: 1,
      fen: game.fen(),
      difficulty: 'easy',
      ...window,
    }), true, `${moves.length} moves`);
  }
});

test('the engine adapter replays a custom-start window to the same position', () => {
  for (const moves of [[], ['Ra6', 'Rg7'], [...SHUFFLE, 'Ra6']]) {
    const game = play(ROOK_ENDING, moves);
    const input = { fen: game.fen(), difficulty: 'easy', ...getAiHistoryWindow(game) };
    assert.equal(createGameFromInput(input).fen(), game.fen(), `${moves.length} moves`);
  }
});

test('a custom start never uses the standard opening book', () => {
  const game = play(ROOK_ENDING, ['Ra6']);
  const tuning = resolveTsTuning({
    fen: game.fen(),
    difficulty: 'easy',
    tuning: { openingBookEnabled: true, openingBookMaxPly: 10 },
    ...getAiHistoryWindow(game),
  });
  assert.equal(tuning?.openingBookEnabled, false);
});

test('the search position counts repetitions from the custom start', () => {
  const twice = play(ROOK_ENDING, SHUFFLE);
  const thrice = play(ROOK_ENDING, [...SHUFFLE, ...SHUFFLE]);
  const position = (game: Chess) => kernelPositionFromInput({
    fen: game.fen(),
    difficulty: 'easy',
    ...getAiHistoryWindow(game),
  }, game);
  assert.equal(position(twice).repetitionCount, 2);
  assert.equal(position(twice).repetitionStatus, 'not-threefold');
  assert.equal(position(thrice).repetitionStatus, 'threefold');
});

test('the application ends a custom-start game on a threefold repetition', () => {
  const game = play(ROOK_ENDING, [...SHUFFLE, ...SHUFFLE]);
  assert.equal(isGameOver(game), true);
  assert.equal(describeGameResult(game, 'b')?.reason, 'threefold');
  assert.equal(isGameOver(play(ROOK_ENDING, SHUFFLE)), false);
  // A cloned game keeps counting from the custom start.
  assert.equal(isGameOver(cloneGameWithHistory(game)), true);
});

test('the move counter of a start FEN gives the first move number and who moves first', () => {
  assert.deepEqual(getFenMoveCounter(undefined), { firstMoveNumber: 1, startsWithBlack: false });
  assert.deepEqual(getFenMoveCounter(STANDARD), { firstMoveNumber: 1, startsWithBlack: false });
  assert.deepEqual(getFenMoveCounter('4k3/7R/1r6/5K2/4P3/8/8/8 b - - 0 40'), { firstMoveNumber: 40, startsWithBlack: true });
  assert.deepEqual(getFenMoveCounter('4k3/7R/1r6/5K2/4P3/8/8/8 w - - 0 0'), { firstMoveNumber: 1, startsWithBlack: false });
});

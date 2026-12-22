import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import { describeGameResult } from '../../src/utils/gameResult';
import { buildPgn } from '../../src/utils/pgnExport';
import { replayFenHistory } from '../../src/utils/fenHistoryReplay';

const names = { w: 'Ada', b: '李' };

test('exports synchronized moves, players and decisive result from a spectator perspective', () => {
  const game = new Chess();
  const fens = [game.fen()];
  for (const san of ['f3', 'e5', 'g4', 'Qh4#']) fens.push(game.move(san).after);
  const pgn = buildPgn({
    names, moves: replayFenHistory(fens).moves, startFen: fens[0], endFen: game.fen(),
    result: describeGameResult(game, null, fens),
  });
  assert.match(pgn, /\[White "Ada"\]/);
  assert.match(pgn, /\[Black "李"\]/);
  assert.match(pgn, /\[Result "0-1"\]/);
  assert.match(pgn, /1\. f3 e5 2\. g4 Qh4# 0-1$/);
  assert.doesNotMatch(pgn, /\[FEN/);
  const restored = new Chess();
  restored.loadPgn(pgn);
  assert.equal(restored.fen(), game.fen());
});

test('round trips a custom or truncated history with Black to move and a nonstandard move number', () => {
  const startFen = '8/5pk1/6p1/3R3p/4P2P/5KP1/8/6r1 b - - 0 17';
  const game = new Chess(startFen);
  game.move('Ra1');
  const pgn = buildPgn({ names, startFen, moves: game.history(), endFen: game.fen(), result: null });
  assert.match(pgn, /\[SetUp "1"\]/);
  assert.ok(pgn.includes(`[FEN "${startFen}"]`));
  assert.match(pgn, /17\.\.\. Ra1 \*$/);
  const restored = new Chess();
  restored.loadPgn(pgn);
  assert.equal(restored.fen(), game.fen());
});

test('draws, header escaping and incomplete replay protection', () => {
  const game = new Chess();
  game.move('e4');
  const input = {
    names: { w: 'A"\\B\n[Site "fake"]', b: '' }, moves: game.history(), endFen: game.fen(),
    result: { winner: null, reason: 'threefold', outcome: 'draw' } as const,
  };
  const pgn = buildPgn(input);
  assert.ok(pgn.includes(String.raw`[White "A\"\\B [Site \"fake\"]"]`));
  assert.equal(pgn.match(/^\[Site /gm)?.length, 1);
  assert.match(pgn, /\[Black "\?"\]/);
  assert.match(pgn, /\[Result "1\/2-1\/2"\]/);
  assert.match(pgn, /1\. e4 1\/2-1\/2$/);
  assert.throws(() => buildPgn({ ...input, moves: [] }));
});

test('empty games have a blank header separator and preserve full Unicode in downloads', () => {
  const game = new Chess();
  const pgn = buildPgn({ names: { w: '♞ 😃', b: 'x\ud800' }, moves: [], endFen: game.fen(), result: null });
  assert.match(pgn, /\[Result "\*"\]\n\n\*$/);
  assert.match(pgn, /♞ 😃/);
  assert.doesNotThrow(() => encodeURIComponent(pgn));
});

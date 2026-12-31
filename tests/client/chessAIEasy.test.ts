import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { EASY_MAX_IMMEDIATE_LOSS, easyCandidates, scoreEasyMoveSafety } from '../../src/utils/chess-ai/chessAIEasy';
import { MAX_MOVES, moveCodeToUci } from '../../src/utils/chess-ai/independent/moveCode';
import { SearchPosition } from '../../src/utils/chess-ai/searchPosition';
import { TsEngineAdapter } from '../../src/workers/tsEngineAdapter';

const codes = (position: SearchPosition): number[] => {
  const buffer = new Int32Array(MAX_MOVES);
  return Array.from(buffer.subarray(0, position.generateMoveCodes(buffer)));
};
const legalMoves = (fen: string): string[] => codes(new SearchPosition(fen)).map(moveCodeToUci);
/** How Easy rates the move `uci`; the position must come back unchanged. */
const rate = (fen: string, uci: string): number => {
  const position = new SearchPosition(fen);
  const move = codes(position).find((code) => moveCodeToUci(code) === uci);
  assert.ok(move, `${uci} must be legal in ${fen}`);
  const score = scoreEasyMoveSafety(position, move);
  assert.equal(position.toFen(), fen);
  return score;
};
const candidates = (fen: string): string[] => easyCandidates(new SearchPosition(fen)).map(moveCodeToUci);

/** Easy's move, asked for as the page does, for one value of the random source. */
const easyMove = (fen: string, random: number): string => {
  const original = Math.random;
  Math.random = () => random;
  try {
    const move = new TsEngineAdapter().computeBestMove({ fen, difficulty: 'easy' });
    assert.ok(move);
    return move;
  } finally {
    Math.random = original;
  }
};

test('Easy never walks its queen into an immediate pawn capture', () => {
  const fen = '7k/8/8/3p4/8/8/8/K3Q3 w - - 0 1';
  assert.ok(rate(fen, 'e1e4') <= -800);
  for (let i = 0; i < 12; i += 1) {
    const game = new Chess(fen);
    const move = easyMove(fen, i / 12);
    game.move(move);
    assert.equal(game.moves({ verbose: true }).some((reply) => reply.captured === 'q'), false, move);
  }
});

test('Easy rejects queen-for-knight bait even if the queen itself captures', () => {
  const fen = 'rnbqkb1r/ppp2ppp/5n2/8/3N4/4P3/PPP2PPP/RNBQKB1R b KQkq - 0 5';
  assert.ok(rate(fen, 'd8d4') < -EASY_MAX_IMMEDIATE_LOSS);
  assert.ok(candidates(fen).length > 5 && !candidates(fen).includes('d8d4'));
});

test('Easy permits an even queen trade instead of banning threatened queens outright', () => {
  // Qxd4 cxd4 exchanges queens rather than hanging one for a pawn.
  assert.equal(rate('7k/8/8/2p5/3q4/8/3Q4/4K3 w - - 0 1', 'd2d4'), 0);
});

test('Easy credits legal recaptures, but does not assume a queen is defended', () => {
  // After Kf1, ...Qxd2 Rxd2 is a fair exchange.
  assert.equal(rate('7k/8/8/8/3q4/8/3Q4/3RK3 w - - 0 1', 'e1f1'), 0);
  // Without the rook, the same move allows ...Qxd2 with no reply.
  assert.equal(rate('7k/8/8/8/3q4/8/3Q4/4K3 w - - 0 1', 'e1f1'), -900);
});

test('Easy does not credit a recapture by a pinned defender', () => {
  // The rook on c3 looks capable of Rxd3 after ...Qxd3, but moving it would
  // expose the king on c1 to the rook on c8.
  assert.equal(rate('2r4k/8/8/3q4/8/2RQ4/7P/2K5 w - - 0 1', 'h2h3'), -900);
});

test('Easy ignores attacks by a pinned piece', () => {
  // The e7 pawn is pinned to the king on e8 and cannot take on d6.
  assert.equal(rate('4k3/4p3/8/8/8/8/8/3QR2K w - - 0 1', 'd1d6'), 0);
});

test('Easy chooses only the least-damaging moves when every move is unsafe', () => {
  // The queen is pinned: taking the rook or letting it be taken next to the
  // king costs 400, any move along the file 900.
  const fen = '1kr5/8/8/8/8/8/2Q5/2K5 w - - 0 1';
  const ratings = legalMoves(fen).map((uci) => [uci, rate(fen, uci)] as const);
  assert.deepEqual(new Set(ratings.map(([, score]) => score)), new Set([-400, -900]));
  assert.deepEqual(candidates(fen), ratings.filter(([, score]) => score === -400).map(([uci]) => uci));
});

test('Easy still produces different legal opening moves for different RNG values', () => {
  const start = new Chess().fen();
  const picks = new Set([0, 0.25, 0.5, 0.75, 0.999].map((value) => easyMove(start, value)));
  for (const move of picks) assert.ok(new Chess().moves().includes(move), move);
  assert.ok(picks.size >= 3, `expected varied Easy moves, got ${[...picks].join(', ')}`);
});

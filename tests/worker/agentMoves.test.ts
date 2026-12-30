import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { describeEnding, lastMoveSan, legalSanMoves, movesText, resolveAgentMove } from '../../worker/src/agentMoves';

const START = new Chess().fen();

function historyOf(...moves: string[]): string[] {
  const game = new Chess();
  const history = [game.fen()];
  for (const move of moves) {
    game.move(move);
    history.push(game.fen());
  }
  return history;
}

test('an agent move can be SAN or UCI', () => {
  const san = resolveAgentMove(START, 'Nf3');
  const uci = resolveAgentMove(START, 'g1f3');
  assert.ok(san.ok && uci.ok);
  assert.equal(san.nextFen, uci.nextFen);
  assert.equal(uci.san, 'Nf3');
});

test('castling with zeros, check marks and annotations are understood', () => {
  const ready = historyOf('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5').at(-1)!;
  const castle = resolveAgentMove(ready, '0-0');
  assert.ok(castle.ok);
  assert.equal(castle.san, 'O-O');
  assert.ok(resolveAgentMove(START, ' e4!? ').ok);
});

test('promotion works in both notations', () => {
  const fen = '8/P6k/8/8/8/8/8/K7 w - - 0 1';
  const uci = resolveAgentMove(fen, 'a7a8q');
  const san = resolveAgentMove(fen, 'a8=Q+');
  assert.ok(uci.ok && san.ok);
  assert.equal(uci.nextFen, san.nextFen);
});

test('illegal, malformed and oversized moves are refused', () => {
  for (const text of ['e5', 'e2e5', 'Ke2', '', 'hello world', 42, null, 'e4'.repeat(20)]) {
    assert.deepEqual(resolveAgentMove(START, text), { ok: false }, String(text));
  }
});

test('the game reads back in SAN with move numbers', () => {
  const history = historyOf('e4', 'e5', 'Nf3');
  assert.equal(movesText(history), '1. e4 e5 2. Nf3');
  assert.equal(lastMoveSan(history), 'Nf3');
  assert.equal(lastMoveSan([START]), null);
  assert.equal(movesText([START]), '');
});

test('legal moves are listed in SAN', () => {
  const moves = legalSanMoves(START);
  assert.equal(moves.length, 20);
  assert.ok(moves.includes('Nf3'));
});

test('endings are named for the agent', () => {
  const mate = historyOf('f3', 'e5', 'g4', 'Qh4#');
  assert.deepEqual(describeEnding(mate.at(-1)!, mate, undefined), { winner: 'b', reason: 'checkmate' });
  assert.equal(describeEnding(START, [START], undefined), null);
  assert.deepEqual(
    describeEnding(START, [START], { winner: 'w', reason: 'resignation' }),
    { winner: 'w', reason: 'resignation' },
  );
  assert.deepEqual(describeEnding('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', [], undefined), { winner: null, reason: 'stalemate' });
});

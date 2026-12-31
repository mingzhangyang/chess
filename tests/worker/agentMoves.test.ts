import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { describeEnding, lastMoveLabel, lastMoveSan, legalSanMoves, movesText, resolveAgentMove } from '../../worker/src/agentMoves';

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

test('a chat message is labelled with the last move on the board', () => {
  assert.equal(lastMoveLabel(historyOf()), '');
  assert.equal(lastMoveLabel(historyOf('e4')), '1. e4');
  assert.equal(lastMoveLabel(historyOf('e4', 'e5')), '1... e5');
  assert.equal(lastMoveLabel(historyOf('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'O-O')), '4. O-O');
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

test('every kind of move reads back as it was played', () => {
  let seed = 7;
  const random = (count: number) => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed % count;
  };
  const seen = { castled: 0, enPassant: 0, promoted: 0, underpromoted: 0 };
  // Pawns about to meet and to promote, and both kings free to castle.
  const starts = [START, 'r3k2r/pPpp1ppp/8/3Pp3/4P1pP/8/P1P2Pp1/R3K2R b KQkq h3 0 1'];
  for (let round = 0; round < 40; round += 1) {
    const game = new Chess(starts[round % starts.length]);
    const history = [game.fen()];
    const sans: string[] = [];
    while (sans.length < 30 && !game.isGameOver()) {
      const moves = game.moves({ verbose: true });
      const special = moves.filter((move) => move.isEnPassant() || move.promotion || move.san.startsWith('O-O'));
      const pool = special.length > 0 && random(3) === 0 ? special : moves;
      const move = pool[random(pool.length)];
      seen.castled += Number(move.san.startsWith('O-O'));
      seen.enPassant += Number(move.isEnPassant());
      seen.promoted += Number(move.promotion === 'q');
      seen.underpromoted += Number(!!move.promotion && move.promotion !== 'q');
      sans.push(game.move(move).san);
      history.push(game.fen());
    }
    const readBack = movesText(history).split(' ').filter((part) => !/^\d+\.+$/.test(part));
    assert.deepEqual(readBack, sans);
  }
  for (const [kind, count] of Object.entries(seen)) assert.ok(count > 0, kind);
});

test('positions no move connects are marked, not guessed', () => {
  assert.equal(movesText([START, historyOf('e4', 'e5').at(-1)!]), '1. ?');
  assert.equal(movesText([START, START]), '1. ?');
});

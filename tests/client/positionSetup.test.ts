import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  START_FEN, movePiece, parseSetup, placePiece, possibleCastling, setupError, setupToFen, toggleCastling, withTurn,
} from '../../src/utils/positionSetup';

const setup = (fen: string) => parseSetup(fen)!;

test('a FEN reads and writes back unchanged', () => {
  const game = new Chess();
  for (const move of ['e4', 'c5', 'Nf3', 'd6', 'Bb5+']) game.move(move);
  for (const fen of [START_FEN, game.fen(), '4k3/7R/1r6/5K2/4P3/8/8/8 b - - 0 1']) {
    assert.equal(setupToFen(setup(fen)), fen);
  }
});

test('unreadable boards are rejected', () => {
  assert.equal(parseSetup('8/8/8 w - - 0 1'), null);
  assert.equal(parseSetup('9/8/8/8/8/8/8/8 w - - 0 1'), null);
  assert.equal(parseSetup('x7/8/8/8/8/8/8/8 w - - 0 1'), null);
});

test('missing fields get their usual values', () => {
  assert.equal(setupToFen(setup('4k3/8/8/8/8/8/8/4K3')), '4k3/8/8/8/8/8/8/4K3 w - - 0 1');
});

test('placing, moving and removing pieces start a fresh position', () => {
  const afterE4 = setup('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1');
  const placed = placePiece(afterE4, 'd4', 'bQ');
  assert.equal(setupToFen(placed), 'rnbqkbnr/pppppppp/8/8/3qP3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  assert.equal(setupToFen(placePiece(placed, 'd4', null)), 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  assert.equal(setupToFen(movePiece(afterE4, 'e4', 'e5')), 'rnbqkbnr/pppppppp/8/4P3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  // A drop off the board takes the piece away.
  assert.equal(setupToFen(movePiece(afterE4, 'e4', null)), 'rnbqkbnr/pppppppp/8/8/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  assert.equal(movePiece(afterE4, 'e5', 'e6'), afterE4);
});

test('castling is kept only while the king and rook stand at home, and can be switched off', () => {
  const start = setup(START_FEN);
  assert.equal(possibleCastling(start.pieces), 'KQkq');
  const rookGone = movePiece(start, 'h1', null);
  assert.equal(setupToFen(rookGone).split(' ')[2], 'Qkq');
  // The player's choice survives: put the rook back and the right returns.
  assert.equal(setupToFen(placePiece(rookGone, 'h1', 'wR')).split(' ')[2], 'KQkq');
  assert.equal(setupToFen(toggleCastling(start, 'q')).split(' ')[2], 'KQk');
  assert.equal(setupToFen(toggleCastling(toggleCastling(start, 'q'), 'q')).split(' ')[2], 'KQkq');
  assert.equal(setupToFen(setup('4k3/8/8/8/8/8/8/4K3 w KQkq - 0 1')).split(' ')[2], '-');
});

test('the side to move can be switched', () => {
  assert.equal(setupToFen(withTurn(setup(START_FEN), 'b')), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1');
});

test('only positions that can be played pass', () => {
  assert.equal(setupError(START_FEN), null);
  assert.equal(setupError('4k3/8/8/8/8/8/8/8 w - - 0 1'), 'whiteKing');
  assert.equal(setupError('4k3/8/8/8/8/8/8/3KK3 w - - 0 1'), 'whiteKing');
  assert.equal(setupError('8/8/8/8/8/8/8/4K3 w - - 0 1'), 'blackKing');
  assert.equal(setupError('4k3/8/8/8/8/8/8/P3K3 w - - 0 1'), 'pawnRank');
  assert.equal(setupError('4k3/8/8/8/8/8/8/R3K2R w - - 0 1'), null);
  // White to move while Black is already in check from the rook on e1.
  assert.equal(setupError('4k3/8/8/8/8/8/8/4R1K1 w - - 0 1'), 'opponentInCheck');
  assert.equal(setupError('4k3/8/8/8/8/8/8/4R1K1 b - - 0 1'), null);
  assert.equal(setupError('not a fen'), 'invalid');
});

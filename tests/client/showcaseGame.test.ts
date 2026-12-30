import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import { FAMOUS_GAMES } from '../../src/data/famousGames';
import { SHOWCASE_GAME_ID, SHOWCASE_MOVES, showcasePieces } from '../../src/data/showcaseGame';
import { piecesFromFen } from '../../src/utils/boardPieces';

const record = FAMOUS_GAMES.find((game) => game.id === SHOWCASE_GAME_ID)!;
const sanMoves = `${record.opening} ${record.continuation}`.split(' ');

const placed = (pieces: ReadonlyArray<{ square: string; color: string; type: string }>) =>
  pieces.map(({ square, color, type }) => `${square}:${color}${type}`).sort();

test('the lobby board follows the recorded game on every move', () => {
  const chess = new Chess();
  assert.equal(SHOWCASE_MOVES.length, sanMoves.length);
  assert.deepEqual(placed(showcasePieces(0).filter((piece) => !piece.captured)), placed(piecesFromFen(chess.fen())));
  sanMoves.forEach((san, index) => {
    const move = chess.move(san);
    assert.equal(SHOWCASE_MOVES[index].slice(0, 4), move.from + move.to, san);
    const shown = showcasePieces(index + 1).filter((piece) => !piece.captured);
    assert.deepEqual(placed(shown), placed(piecesFromFen(chess.fen())), `after ${san}`);
  });
  assert.ok(chess.isCheckmate());
});

test('a piece keeps its id for the whole game, so it slides instead of jumping', () => {
  const start = showcasePieces(0);
  const end = showcasePieces(SHOWCASE_MOVES.length);
  assert.equal(new Set(start.map((piece) => piece.id)).size, 32);
  assert.deepEqual(end.map((piece) => piece.id), start.map((piece) => piece.id));
  const queen = end.find((piece) => piece.id === 'd1')!;
  assert.deepEqual([queen.square, queen.captured], ['b8', true]);
});

test('pieces are read from a FEN', () => {
  assert.deepEqual(placed(piecesFromFen('4k3/8/3K4/3P4/8/8/8/8 w - - 0 1')), ['d5:wp', 'd6:wk', 'e8:bk']);
});

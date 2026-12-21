import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import {
  FAMOUS_POSITIONS,
  FAMOUS_POSITION_CATEGORIES,
  getFamousPosition,
} from '../../src/data/famousPositions';
import { SUPPORTED_LANGUAGES } from '../../src/i18n/language';
import { isGameOver } from '../../src/utils/gameResult';

const standardFen = new Chess().fen();

test('the library has 10 to 15 positions covering every category', () => {
  assert.ok(FAMOUS_POSITIONS.length >= 10 && FAMOUS_POSITIONS.length <= 15, `${FAMOUS_POSITIONS.length} positions`);
  for (const category of FAMOUS_POSITION_CATEGORIES) {
    assert.ok(FAMOUS_POSITIONS.some((position) => position.category === category), category);
  }
  for (const position of FAMOUS_POSITIONS) {
    assert.ok(FAMOUS_POSITION_CATEGORIES.includes(position.category), `${position.id}: category ${position.category}`);
  }
});

test('ids are unique, URL-safe and found by getFamousPosition', () => {
  const ids = FAMOUS_POSITIONS.map((position) => position.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const position of FAMOUS_POSITIONS) {
    assert.match(position.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.equal(getFamousPosition(position.id), position);
  }
  assert.equal(getFamousPosition('no-such-position'), undefined);
  assert.equal(getFamousPosition(undefined), undefined);
});

test('every name and goal exists in all five languages', () => {
  assert.deepEqual([...SUPPORTED_LANGUAGES].sort(), ['en', 'es', 'fr', 'ja', 'zh']);
  for (const position of FAMOUS_POSITIONS) {
    for (const field of ['name', 'goal'] as const) {
      assert.deepEqual(Object.keys(position[field]).sort(), [...SUPPORTED_LANGUAGES].sort(), `${position.id}.${field}`);
      for (const language of SUPPORTED_LANGUAGES) {
        const text = position[field][language];
        assert.ok(text.trim().length > 0 && text === text.trim(), `${position.id}.${field}.${language}`);
      }
    }
    // A copied English goal is not a translation.
    assert.match(position.goal.zh, /\p{Script=Han}/u, `${position.id} zh goal`);
    assert.match(position.goal.ja, /[\p{Script=Hiragana}\p{Script=Katakana}]/u, `${position.id} ja goal`);
    for (const language of ['fr', 'es', 'ja', 'zh'] as const) {
      assert.notEqual(position.goal[language], position.goal.en, `${position.id} ${language} goal`);
    }
  }
});

test('every FEN is a legal, unfinished position with the player to move', () => {
  for (const position of FAMOUS_POSITIONS) {
    const game = new Chess(position.fen);
    assert.equal(game.fen(), position.fen, `${position.id}: FEN is not in chess.js canonical form`);
    assert.notEqual(position.fen, standardFen, position.id);
    assert.equal(game.turn(), position.playerColor, `${position.id}: side to move`);
    assert.equal(isGameOver(game), false, `${position.id}: already over`);
    assert.ok(game.moves().length > 0, `${position.id}: no legal moves`);

    // chess.js does not reject a position where the side not to move is in check.
    const fields = position.fen.split(' ');
    fields[1] = fields[1] === 'w' ? 'b' : 'w';
    fields[3] = '-';
    assert.equal(new Chess(fields.join(' ')).isCheck(), false, `${position.id}: the side not to move is in check`);

    const pieces = position.fen.split(' ')[0];
    assert.equal(pieces.split('K').length - 1, 1, `${position.id}: white kings`);
    assert.equal(pieces.split('k').length - 1, 1, `${position.id}: black kings`);
  }
});

test('every position names its players and year or theory, and a checkable source', () => {
  for (const position of FAMOUS_POSITIONS) {
    assert.ok(position.source.trim().length >= 20, `${position.id}: source`);
    if (position.category === 'game') {
      assert.match(position.source, /\b1[5-9]\d\d\b/, `${position.id}: game source needs a year`);
      assert.match(position.source, / – | vs\.? /, `${position.id}: game source needs both players`);
    }
  }
});

// Each game and tactic position below is the board after the moves of a published record
// (Wikipedia article in the comment); the library's FEN must be exactly that position.
const RECORDS: Record<string, string> = {
  // Wikipedia: Game of the Century (chess), Donald Byrne – Robert J. Fischer, position after 17.Kf1.
  'byrne-fischer-1956': 'Nf3 Nf6 c4 g6 Nc3 Bg7 d4 O-O Bf4 d5 Qb3 dxc4 Qxc4 c6 e4 Nbd7 Rd1 Nb6 Qc5 Bg4 Bg5 Na4 Qa3 Nxc3 bxc3 Nxe4 Bxe7 Qb6 Bc4 Nxc3 Bc5 Rfe8+ Kf1',
  // Wikipedia: Immortal Game, Anderssen – Kieseritzky, position after 21...Kd8.
  'immortal-1851': 'e4 e5 f4 exf4 Bc4 Qh4+ Kf1 b5 Bxb5 Nf6 Nf3 Qh6 d3 Nh5 Nh4 Qg5 Nf5 c6 g4 Nf6 Rg1 cxb5 h4 Qg6 h5 Qg5 Qf3 Ng8 Bxf4 Qf6 Nc3 Bc5 Nd5 Qxb2 Bd6 Bxg1 e5 Qxa1+ Ke2 Na6 Nxg7+ Kd8',
  // Wikipedia: Evergreen Game, Anderssen – Dufresne, position after 19...Qxf3.
  'evergreen-1852': 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O d3 Qb3 Qf6 e5 Qg6 Re1 Nge7 Ba3 b5 Qxb5 Rb8 Qa4 Bb6 Nbd2 Bb7 Ne4 Qf5 Bxd3 Qh5 Nf6+ gxf6 exf6 Rg8 Rad1 Qxf3',
  // Wikipedia: Opera Game, Morphy – Duke of Brunswick and Count Isouard, position after 15...Nxd7.
  'opera-1858': 'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7',
  // Wikipedia: Lasker versus Bauer, Amsterdam, 1889, position after 14...Nxh5.
  'lasker-bauer-1889': 'f4 d5 e3 Nf6 b3 e6 Bb2 Be7 Bd3 b6 Nc3 Bb7 Nf3 Nbd7 O-O O-O Ne2 c5 Ng3 Qc7 Ne5 Nxe5 Bxe5 Qc6 Qe2 a6 Nh5 Nxh5',
  // Wikipedia: Légal trap, Légal – Saint Brie, Paris 1750, position after 5...Bxd1.
  'legal-mate': 'e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1',
  // Wikipedia: Greek gift sacrifice, position after 1.e4 e6 2.d4 d5 3.Nc3 Nf6 4.e5 Nfd7 5.Nf3 Bb4 6.Bd3 O-O.
  'greek-gift': 'e4 e6 d4 d5 Nc3 Nf6 e5 Nfd7 Nf3 Bb4 Bd3 O-O',
};

test('game and tactic positions equal the board after their published records', () => {
  for (const [id, moves] of Object.entries(RECORDS)) {
    const position = getFamousPosition(id);
    assert.ok(position, id);
    const game = new Chess();
    for (const move of moves.split(' ')) game.move(move);
    assert.equal(position.fen, game.fen(), id);
  }
});

// The remaining positions are published diagrams: the piece placement must match
// the diagram, and the theoretical result was checked in the Lichess tablebase
// (kpk-key-squares white wins, reti-1921 draw, rook-lucena white wins (mate in 21),
// rook-philidor draw, rook-vancura draw) or by exhaustive mate search (smothered-mate: mate in 4).
const DIAGRAM_PLACEMENTS: Record<string, string> = {
  // Wikipedia: Opposition (chess), "White to move" with a pawn on d5.
  'kpk-key-squares': '4k3/8/3K4/3P4/8/8/8/8',
  // Wikipedia: Réti endgame study, Richard Réti, 1921, White to play and draw.
  'reti-1921': '7K/8/k1P5/7p/8/8/8/8',
  // Wikipedia: Lucena position, White wins (mate in 21).
  'rook-lucena': '1K1k4/1P6/8/8/8/8/r7/2R5',
  // Wikipedia: Rook and pawn versus rook endgame, Philidor's position (third-rank defense).
  'rook-philidor': '4k3/7R/1r6/5K2/4P3/8/8/8',
  // Wikipedia: Rook and pawn versus rook endgame, Vančura position.
  'rook-vancura': 'R7/6k1/P4r2/8/2K5/8/8/8',
  // Wikipedia: Smothered mate, diagram "Smothered mate after 27.Nf7+ Kg8 28.Nh6+ Kh8 29.Qg8+ Rxg8 30.Nf7#".
  'smothered-mate': '4r2k/2pRP1pp/2p5/p4pN1/2Q3n1/q5P1/P3PP1P/6K1',
};

test('diagram positions keep the published piece placement', () => {
  for (const [id, placement] of Object.entries(DIAGRAM_PLACEMENTS)) {
    const position = getFamousPosition(id);
    assert.ok(position, id);
    assert.equal(position.fen.split(' ')[0], placement, id);
  }
});

test('every position is covered by a record or a diagram, and none by both', () => {
  const documented = [...Object.keys(RECORDS), ...Object.keys(DIAGRAM_PLACEMENTS)];
  assert.equal(new Set(documented).size, documented.length);
  assert.deepEqual(documented.sort(), FAMOUS_POSITIONS.map((position) => position.id).sort());
});

test('the player moves first from the position that the goal describes', () => {
  // The tablebase result of the endgames: the player's side is the one the goal speaks about.
  assert.equal(getFamousPosition('rook-philidor')?.playerColor, 'b');
  assert.equal(getFamousPosition('rook-vancura')?.playerColor, 'b');
  assert.equal(getFamousPosition('byrne-fischer-1956')?.playerColor, 'b');
  assert.equal(getFamousPosition('rook-lucena')?.playerColor, 'w');
});

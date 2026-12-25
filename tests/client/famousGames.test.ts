import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import { FAMOUS_GAMES, getFamousGame } from '../../src/data/famousGames';
import { FAMOUS_POSITIONS, getFamousPosition } from '../../src/data/famousPositions';
import { SUPPORTED_LANGUAGES } from '../../src/i18n/language';
import {
  createGuessState,
  guessReducer,
  isGuessComplete,
  loadGuessGame,
  type GuessGame,
  type GuessState,
} from '../../src/utils/guessGame';

const load = (id: string): GuessGame => {
  const game = getFamousGame(id);
  assert.ok(game, id);
  return loadGuessGame(game);
};
const nextMove = (guess: GuessGame, state: GuessState) => guess.moves[state.ply];
const guessNext = (guess: GuessGame, state: GuessState): GuessState => {
  const { from, to } = nextMove(guess, state);
  return guessReducer(guess, state, { type: 'guess', from, to });
};

test('every famous game belongs to a practice position and is listed by year', () => {
  const ids = FAMOUS_GAMES.map((game) => game.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const game of FAMOUS_GAMES) {
    const position = getFamousPosition(game.id);
    assert.ok(position, game.id);
    assert.ok(position.source.includes(String(game.year)), `${game.id}: ${game.year} is not in the source`);
  }
  const years = FAMOUS_GAMES.map((game) => game.year);
  assert.deepEqual(years, [...years].sort((a, b) => a - b));
  // Every position from a famous game can be played through.
  for (const { id, category } of FAMOUS_POSITIONS) {
    if (category === 'game') assert.ok(getFamousGame(id), id);
  }
  assert.equal(getFamousGame('rook-lucena'), undefined);
});

test('every record is legal, written in canonical SAN and passes through the position', () => {
  for (const game of FAMOUS_GAMES) {
    const guess = loadGuessGame(game);
    const written = [game.opening, game.continuation].filter(Boolean).join(' ').split(' ');
    assert.deepEqual(guess.moves.map((move) => move.san), written, game.id);
    assert.equal(guess.moves[guess.startPly].before, getFamousPosition(game.id)!.fen, game.id);
    if (game.opening) assert.equal(guess.moves[0].before, new Chess().fen(), game.id);
    else assert.equal(guess.startPly, 0, game.id);
  }
});

test('the published games end as recorded', () => {
  const finalFens: Record<string, string> = {
    'byrne-fischer-1956': '1Q6/5pk1/2p3p1/1p2N2p/1b5P/1bn5/2r3P1/2K5',
    'immortal-1851': 'r1bk3r/p2pBpNp/n4n2/1p1NP2P/6P1/3P4/P1P1K3/q5b1',
    'evergreen-1852': '1r3kr1/pbpBBp1p/1b3P2/8/8/2P2q2/P4PPP/3R2K1',
    'opera-1858': '1n1Rkb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2K5',
    'lasker-bauer-1889': '8/8/1p1rk3/8/7P/1P1Q4/P1PP2P1/6K1',
    'rotlewi-rubinstein-1907': '6k1/5ppp/pb2p3/1p2P3/1P2bPnP/P6r/1B4QP/R4R1K',
    'reti-tartakower-1910': 'rnbB1b1r/ppk2ppp/2p5/4q3/4n3/8/PPP2PPP/2KR1BNR',
    'levitsky-marshall-1912': '5rk1/pp4pp/4p3/2R3Q1/3n4/6qr/P1P2PPP/5RK1',
    'botvinnik-capablanca-1938': '6k1/p3P2p/1p3Q2/3p3K/2pP2P1/1nP5/7P/4q3',
    'kasparov-topalov-1999': '8/Q6p/6p1/5p2/5P2/2p3P1/3r3P/2K1k3',
    'legal-mate': 'rn1q1bnr/ppp1kB1p/3p2p1/3NN3/4P3/8/PPPP1PPP/R1BbK2R',
    'smothered-mate': '6rk/2pRPNpp/2p5/p4p2/6n1/q5P1/P3PP1P/6K1',
  };
  assert.deepEqual(Object.keys(finalFens).sort(), FAMOUS_GAMES.map((game) => game.id).sort());
  for (const [id, placement] of Object.entries(finalFens)) {
    assert.equal(load(id).moves.at(-1)!.after.split(' ')[0], placement, id);
  }
});

test('the guessing covers the announced number of moves and ends on one of them', () => {
  for (const game of FAMOUS_GAMES) {
    const guess = loadGuessGame(game);
    const { playerColor } = getFamousPosition(game.id)!;
    const guessed = guess.moves.slice(guess.startPly, guess.endPly);
    assert.equal(guessed.filter((move) => move.color === playerColor).length, game.guesses, game.id);
    assert.equal(guessed.at(-1)!.color, playerColor, game.id);
    assert.ok(guess.endPly <= guess.moves.length, game.id);
  }
});

// A guess is compared with the record, so an equally fast mate would be turned down unfairly.
test('no guessed move has another mate that is just as fast', () => {
  const canMate = (game: Chess, moves: number): boolean => game.moves().some((san) => {
    if (moves === 1 && !san.endsWith('#')) return false;
    return forcesMate(game, san, moves);
  });
  const forcesMate = (game: Chess, san: string, moves: number): boolean => {
    game.move(san);
    try {
      if (game.isCheckmate()) return true;
      if (moves === 1 || game.isGameOver()) return false;
      return game.moves().every((reply) => {
        game.move(reply);
        const mated = canMate(game, moves - 1);
        game.undo();
        return mated;
      });
    } finally {
      game.undo();
    }
  };
  for (const { id } of FAMOUS_GAMES) {
    const guess = load(id);
    if (!guess.moves[guess.endPly - 1].san.endsWith('#')) continue;
    for (const [ply, movesLeft] of [[guess.endPly - 1, 1], [guess.endPly - 3, 2]]) {
      if (ply < guess.startPly) continue;
      const game = new Chess(guess.moves[ply].before);
      const mates = game.moves().filter((san) => forcesMate(game, san, movesLeft));
      assert.deepEqual(mates, [guess.moves[ply].san], `${id} mate in ${movesLeft}`);
    }
  }
});

test('every lesson is translated', () => {
  for (const { id, lesson } of FAMOUS_GAMES) {
    assert.deepEqual(Object.keys(lesson).sort(), [...SUPPORTED_LANGUAGES].sort(), id);
    assert.equal(new Set(Object.values(lesson)).size, SUPPORTED_LANGUAGES.length, id);
    assert.match(lesson.zh, /\p{Script=Han}/u, id);
    assert.match(lesson.ja, /\p{Script=Hiragana}/u, id);
  }
});

test('finding every move first time scores all of them', () => {
  for (const game of FAMOUS_GAMES) {
    const guess = loadGuessGame(game);
    let state = createGuessState(guess);
    assert.equal(state.ply, guess.startPly);
    while (!isGuessComplete(guess, state)) {
      state = guessNext(guess, state);
      if (!isGuessComplete(guess, state)) state = guessReducer(guess, state, { type: 'reply' });
    }
    assert.equal(state.ply, guess.endPly, game.id);
    assert.equal(state.firstTry, game.guesses, game.id);
  }
});

test('a different move stays on the board position and costs the first-try point once', () => {
  const guess = load('opera-1858');
  const start = createGuessState(guess);
  const wrong = guessReducer(guess, start, { type: 'guess', from: 'b3', to: 'e6' });
  assert.equal(wrong.ply, start.ply);
  assert.equal(wrong.wrongMove, 'Qxe6+');
  const again = guessReducer(guess, wrong, { type: 'guess', from: 'b3', to: 'b7' });
  assert.equal(again.wrongMove, 'Qb7');
  const found = guessNext(guess, again);
  assert.equal(found.ply, start.ply + 1);
  assert.equal(found.firstTry, 0);
  assert.equal(found.wrongMove, null);
  // The next move can still be found at the first try.
  const finished = guessNext(guess, guessReducer(guess, found, { type: 'reply' }));
  assert.ok(isGuessComplete(guess, finished));
  assert.equal(finished.firstTry, 1);
});

test('an illegal move is ignored and costs nothing', () => {
  const guess = load('opera-1858');
  const start = createGuessState(guess);
  assert.equal(guessReducer(guess, start, { type: 'guess', from: 'b3', to: 'h8' }), start);
});

test('the first hint names the piece and the second plays the move', () => {
  const guess = load('opera-1858');
  const hinted = guessReducer(guess, createGuessState(guess), { type: 'hint' });
  assert.equal(hinted.ply, guess.startPly);
  assert.equal(hinted.hinted, true);
  const shown = guessReducer(guess, hinted, { type: 'hint' });
  assert.equal(shown.ply, guess.startPly + 1);
  assert.equal(shown.firstTry, 0);
  assert.equal(shown.hinted, false);
  // A move found after a hint does not count as a first try either.
  assert.equal(guessNext(guess, hinted).firstTry, 0);
});

test('the player cannot move for the opponent, nor after the last guess', () => {
  const guess = load('byrne-fischer-1956');
  const waiting = guessNext(guess, createGuessState(guess));
  assert.equal(guessNext(guess, waiting), waiting);
  assert.equal(guessReducer(guess, waiting, { type: 'hint' }), waiting);
  const start = createGuessState(guess);
  assert.equal(guessReducer(guess, start, { type: 'reply' }), start);

  const done: GuessState = { ...start, ply: guess.endPly };
  assert.ok(isGuessComplete(guess, done));
  for (const type of ['hint', 'reply'] as const) assert.equal(guessReducer(guess, done, { type }), done);
  assert.deepEqual(guessReducer(guess, done, { type: 'restart' }), start);
});

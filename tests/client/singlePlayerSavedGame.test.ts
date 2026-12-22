import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';
import {
  SINGLE_PLAYER_SAVED_GAME_KEY,
  getSavedGameMoveNumber,
  persistSinglePlayerGame,
  readSavedSinglePlayerGame,
  type SavedSinglePlayerGame,
} from '../../src/utils/singlePlayerSavedGame';
import { restoreSavedSinglePlayerGame } from '../../src/utils/restoreSinglePlayerGame';

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.has(key) ? this.values.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function play(moves: string[]): Chess {
  const game = new Chess();
  for (const move of moves) game.move(move);
  return game;
}

test('an in-progress game round-trips with its history, color and difficulty', () => {
  const storage = new MemoryStorage();
  const game = play(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
  persistSinglePlayerGame(storage, game, 'hard', 'b', 1234);

  const saved = readSavedSinglePlayerGame(storage);
  assert.deepEqual(saved, {
    version: 2,
    difficulty: 'hard',
    playerColor: 'b',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'],
    savedAt: 1234,
  });

  const restored = restoreSavedSinglePlayerGame(saved!);
  assert.ok(restored);
  assert.equal(restored.game.fen(), game.fen());
  assert.deepEqual(restored.game.history(), game.history());
  assert.deepEqual(restored.moves.map(move => move.san), game.history());
  assert.equal(restored.moves.at(-1)?.after, game.fen());
  assert.deepEqual(restored.lastMove, { from: 'f1', to: 'b5' });
  assert.equal(restored.playerColor, 'b');
});

test('a World Champion Difficulty game can be saved and resumed', () => {
  const storage = new MemoryStorage();
  persistSinglePlayerGame(storage, play(['e4', 'e5']), 'wcd', 'w', 99);
  assert.equal(readSavedSinglePlayerGame(storage)?.difficulty, 'wcd');
});

test('promotions survive a save and restore', () => {
  const storage = new MemoryStorage();
  const game = new Chess();
  for (const move of ['a4', 'b5', 'axb5', 'a6', 'bxa6', 'Bb7', 'axb7', 'Nc6', 'bxa8=N']) game.move(move);
  persistSinglePlayerGame(storage, game, 'easy', 'w');

  const restored = restoreSavedSinglePlayerGame(readSavedSinglePlayerGame(storage)!);
  assert.equal(restored?.game.fen(), game.fen());
});

test('fresh, finished and reset games clear the saved entry', () => {
  const storage = new MemoryStorage();
  persistSinglePlayerGame(storage, play(['e4']), 'easy', 'w');
  assert.ok(storage.getItem(SINGLE_PLAYER_SAVED_GAME_KEY));

  persistSinglePlayerGame(storage, new Chess(), 'easy', 'w');
  assert.equal(storage.getItem(SINGLE_PLAYER_SAVED_GAME_KEY), null);

  persistSinglePlayerGame(storage, play(['e4']), 'easy', 'w');
  persistSinglePlayerGame(storage, play(['f3', 'e5', 'g4', 'Qh4#']), 'easy', 'w');
  assert.equal(storage.getItem(SINGLE_PLAYER_SAVED_GAME_KEY), null);
});

// A threefold repetition chess.js alone misses: after ...d5 the e5 pawn is
// pinned to the king on c3 by the bishop on g7, so exd6 is not a legal move.
const PINNED_EN_PASSANT_THREEFOLD = ['e4', 'g6', 'e5', 'Bg7', 'd3', 'Nh6', 'Kd2', 'Ng8', 'Kc3', 'Nh6', 'Nf3', 'd5',
  'Ng1', 'Ng8', 'Nf3', 'Nh6', 'Ng1', 'Ng8', 'Nf3', 'Nh6'];

test('a threefold repetition with an unusable en-passant right counts as finished', () => {
  const game = play(PINNED_EN_PASSANT_THREEFOLD);
  assert.equal(game.isGameOver(), false, 'chess.js alone misses this draw');
  const storage = new MemoryStorage();
  persistSinglePlayerGame(storage, play(['e4']), 'easy', 'w');
  persistSinglePlayerGame(storage, game, 'easy', 'w');
  assert.equal(storage.getItem(SINGLE_PLAYER_SAVED_GAME_KEY), null);
  const base: SavedSinglePlayerGame = { version: 1, difficulty: 'easy', playerColor: 'w', moves: [], savedAt: 1 };
  assert.equal(restoreSavedSinglePlayerGame({ ...base, moves: PINNED_EN_PASSANT_THREEFOLD }), null);
  assert.ok(restoreSavedSinglePlayerGame({ ...base, moves: PINNED_EN_PASSANT_THREEFOLD.slice(0, -4) }));
});

test('malformed or unknown saved entries are ignored', () => {
  const storage = new MemoryStorage();
  const valid = { version: 1, difficulty: 'medium', playerColor: 'w', moves: ['e4', 'e5'], savedAt: 1 };
  const cases: unknown[] = [
    'not json',
    null,
    { ...valid, version: 3 },
    { ...valid, version: 0 },
    { ...valid, difficulty: 'legend' },
    { ...valid, playerColor: 'red' },
    { ...valid, moves: 'e4 e5' },
    { ...valid, moves: [] },
    { ...valid, moves: [1, 2] },
  ];
  for (const entry of cases) {
    storage.setItem(SINGLE_PLAYER_SAVED_GAME_KEY, typeof entry === 'string' ? entry : JSON.stringify(entry));
    assert.equal(readSavedSinglePlayerGame(storage), null, JSON.stringify(entry));
  }

  storage.setItem(SINGLE_PLAYER_SAVED_GAME_KEY, JSON.stringify(valid));
  assert.equal(readSavedSinglePlayerGame(storage)?.difficulty, 'medium');
});

test('restoring rejects tampered moves and already finished games', () => {
  const base: SavedSinglePlayerGame = { version: 1, difficulty: 'easy', playerColor: 'w', moves: [], savedAt: 1 };
  assert.equal(restoreSavedSinglePlayerGame({ ...base, moves: ['e4', 'e4'] }), null);
  assert.equal(restoreSavedSinglePlayerGame({ ...base, moves: ['Qxf7#'] }), null);
  assert.equal(restoreSavedSinglePlayerGame({ ...base, moves: ['f3', 'e5', 'g4', 'Qh4#'] }), null);
  assert.equal(restoreSavedSinglePlayerGame({ ...base, moves: [] }), null);
});

test('the lobby-side saved-game module keeps chess.js out of the initial bundle', () => {
  const source = readFileSync(path.resolve(process.cwd(), 'src/utils/singlePlayerSavedGame.ts'), 'utf8');
  assert.doesNotMatch(source, /^import (?!type )[^\n]*from '(chess\.js|\.\/restoreSinglePlayerGame)'/m);
  // Its game-over test comes from gameResult, which must stay free of the chess.js runtime too.
  const result = readFileSync(path.resolve(process.cwd(), 'src/utils/gameResult.ts'), 'utf8');
  assert.doesNotMatch(result, /^import (?!type )[^\n]*from 'chess\.js'/m);
  const app = readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const lobby = readFileSync(path.resolve(process.cwd(), 'src/components/Lobby.tsx'), 'utf8');
  for (const source of [app, lobby]) {
    assert.doesNotMatch(source, /restoreSinglePlayerGame|from 'chess\.js'/);
  }
});

// Philidor's third-rank defence (Black to move): a custom start with Black first.
const ROOK_ENDING = '4k3/7R/1r6/5K2/4P3/8/8/8 b - - 0 40';

function playFrom(fen: string, moves: string[]): Chess {
  const game = new Chess(fen);
  for (const move of moves) game.move(move);
  return game;
}

test('a game from a custom start round-trips with its start FEN and position id', () => {
  const storage = new MemoryStorage();
  const game = playFrom(ROOK_ENDING, ['Ra6', 'Rg7', 'Rb6']);
  persistSinglePlayerGame(storage, game, 'medium', 'b', 99, 'rook-philidor');

  const saved = readSavedSinglePlayerGame(storage);
  assert.deepEqual(saved, {
    version: 2,
    difficulty: 'medium',
    playerColor: 'b',
    moves: ['Ra6', 'Rg7', 'Rb6'],
    savedAt: 99,
    startFen: ROOK_ENDING,
    positionId: 'rook-philidor',
  });

  const restored = restoreSavedSinglePlayerGame(saved!);
  assert.ok(restored);
  assert.equal(restored.game.fen(), game.fen());
  assert.deepEqual(restored.game.history(), ['Ra6', 'Rg7', 'Rb6']);
  assert.deepEqual(restored.lastMove, { from: 'a6', to: 'b6' });
});

test('a standard game saves no start FEN or position id', () => {
  const storage = new MemoryStorage();
  persistSinglePlayerGame(storage, play(['e4', 'e5']), 'easy', 'w', 5);
  const raw = JSON.parse(storage.getItem(SINGLE_PLAYER_SAVED_GAME_KEY)!);
  assert.equal('startFen' in raw, false);
  assert.equal('positionId' in raw, false);
});

test('a custom-start game without moves is not saved', () => {
  const storage = new MemoryStorage();
  persistSinglePlayerGame(storage, play(['e4']), 'easy', 'w');
  persistSinglePlayerGame(storage, new Chess(ROOK_ENDING), 'easy', 'b', 1, 'rook-philidor');
  assert.equal(storage.getItem(SINGLE_PLAYER_SAVED_GAME_KEY), null);
});

test('a version 1 save from before famous positions still restores', () => {
  const storage = new MemoryStorage();
  storage.setItem(SINGLE_PLAYER_SAVED_GAME_KEY, JSON.stringify({
    version: 1, difficulty: 'hard', playerColor: 'b', moves: ['e4', 'e5', 'Nf3'], savedAt: 7,
  }));
  const saved = readSavedSinglePlayerGame(storage);
  assert.ok(saved);
  assert.equal(saved.version, 1);
  assert.equal(saved.startFen, undefined);
  const restored = restoreSavedSinglePlayerGame(saved);
  assert.deepEqual(restored?.game.history(), ['e4', 'e5', 'Nf3']);
  assert.equal(restored?.playerColor, 'b');
});

test('moves that are only legal from the standard start do not restore onto a custom start', () => {
  const base: SavedSinglePlayerGame = { version: 2, difficulty: 'easy', playerColor: 'w', moves: ['e4', 'e5'], savedAt: 1 };
  assert.ok(restoreSavedSinglePlayerGame(base));
  assert.equal(restoreSavedSinglePlayerGame({ ...base, startFen: ROOK_ENDING }), null);
});

test('an illegal or finished start FEN does not restore', () => {
  const base: SavedSinglePlayerGame = { version: 2, difficulty: 'easy', playerColor: 'b', moves: ['Ra6'], savedAt: 1 };
  assert.ok(restoreSavedSinglePlayerGame({ ...base, startFen: ROOK_ENDING }));
  assert.equal(restoreSavedSinglePlayerGame({ ...base, startFen: 'not a fen' }), null);
  assert.equal(restoreSavedSinglePlayerGame({ ...base, startFen: '8/8/8/8/8/8/8/8 b - - 0 1' }), null);
});

test('malformed version 2 fields are ignored', () => {
  const storage = new MemoryStorage();
  const valid = { version: 2, difficulty: 'easy', playerColor: 'w', moves: ['e4'], savedAt: 1 };
  const cases: unknown[] = [
    { ...valid, version: 3 },
    { ...valid, startFen: 42 },
    { ...valid, startFen: '' },
    { ...valid, startFen: `${'8/'.repeat(80)}8 w - - 0 1` },
    { ...valid, positionId: 42 },
  ];
  for (const entry of cases) {
    storage.setItem(SINGLE_PLAYER_SAVED_GAME_KEY, JSON.stringify(entry));
    assert.equal(readSavedSinglePlayerGame(storage), null, JSON.stringify(entry));
  }
  storage.setItem(SINGLE_PLAYER_SAVED_GAME_KEY, JSON.stringify({ ...valid, startFen: ROOK_ENDING, positionId: 'rook-philidor' }));
  assert.equal(readSavedSinglePlayerGame(storage)?.startFen, ROOK_ENDING);
});

test('the next move number follows the start FEN, not just the saved move count', () => {
  const standard: SavedSinglePlayerGame = { version: 2, difficulty: 'easy', playerColor: 'w', moves: ['e4', 'e5', 'Nf3'], savedAt: 1 };
  assert.equal(getSavedGameMoveNumber(standard), 2);
  assert.equal(getSavedGameMoveNumber({ ...standard, version: 1 }), 2);
  // Black to move on move 40: one ply finishes move 40, then White plays move 41.
  const custom = { ...standard, startFen: ROOK_ENDING, moves: ['Ra6'] };
  assert.equal(getSavedGameMoveNumber(custom), 41);
  assert.equal(getSavedGameMoveNumber({ ...custom, moves: ['Ra6', 'Rg7'] }), 41);
  assert.equal(getSavedGameMoveNumber({ ...custom, moves: ['Ra6', 'Rg7', 'Rb6'] }), 42);
  assert.equal(getSavedGameMoveNumber({ ...custom, moves: ['Ra6', 'Rg7', 'Rb6', 'Rh7'] }), 42);
});

test('storage failures never break gameplay', () => {
  const throwing = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('quota'); },
    removeItem: () => { throw new Error('denied'); },
  };
  assert.equal(readSavedSinglePlayerGame(throwing), null);
  assert.equal(readSavedSinglePlayerGame(null), null);
  assert.doesNotThrow(() => persistSinglePlayerGame(throwing, play(['e4']), 'easy', 'w'));
  assert.doesNotThrow(() => persistSinglePlayerGame(null, play(['e4']), 'easy', 'w'));
});

test('only a successful save of a resumable game warrants a saved message', () => {
  const game = new Chess();
  const storage = new MemoryStorage();
  const save = () => persistSinglePlayerGame(storage, game, 'easy', 'w');
  assert.equal(save(), false);
  game.move('e4');
  assert.equal(save(), true);
  storage.setItem = () => { throw new Error('quota'); };
  assert.equal(save(), false);
});

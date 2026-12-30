import assert from 'node:assert/strict';
import test from 'node:test';
import { RATED_OPPONENTS } from '../../src/utils/ratedOpponents';
import {
  FIRST_ESTIMATE_GAMES,
  RATING_TEST_KEY,
  SELF_LEVELS,
  describeEstimate,
  estimateRating,
  finishRatedGame,
  playRatedGame,
  readRatingTest,
  recordRatedMoves,
  saveRatingTest,
  startRatingTest,
  type RatingTest,
} from '../../src/utils/ratingTest';

const memoryStorage = (initial?: string) => {
  const items = new Map<string, string>(initial === undefined ? [] : [[RATING_TEST_KEY, initial]]);
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
    removeItem: (key: string) => { items.delete(key); },
  };
};
const play = (test: RatingTest, score: 0 | 0.5 | 1): RatingTest => finishRatedGame(playRatedGame(test), score);
const against = (opponent: number, scores: Array<0 | 0.5 | 1>): RatingTest =>
  ({ ...startRatingTest('casual'), results: scores.map((score) => ({ opponent, score })) });
const lowest = RATED_OPPONENTS[0].rating;
const highest = RATED_OPPONENTS.at(-1)!.rating;

test('the first opponent follows the self-assessment', () => {
  const first = SELF_LEVELS.map((level) => playRatedGame(startRatingTest(level)).current!.opponent);
  assert.deepEqual(first, [...first].sort((a, b) => a - b));
  assert.equal(new Set(first).size, SELF_LEVELS.length);
  for (const rating of first) assert.ok(RATED_OPPONENTS.some((opponent) => opponent.rating === rating));
});

test('a win brings a stronger opponent, a loss a weaker one', () => {
  const start = playRatedGame(startRatingTest('casual'));
  const { opponent } = start.current!;
  assert.ok(playRatedGame(finishRatedGame(start, 1)).current!.opponent > opponent);
  assert.ok(playRatedGame(finishRatedGame(start, 0)).current!.opponent < opponent);
});

test('the player alternates colors, White first', () => {
  let state = startRatingTest('club');
  const colors: string[] = [];
  for (let game = 0; game < 4; game += 1) {
    state = playRatedGame(state);
    colors.push(state.current!.playerColor);
    state = finishRatedGame(state, 0.5);
  }
  assert.deepEqual(colors, ['w', 'b', 'w', 'b']);
});

test('an unfinished game is continued, not replaced', () => {
  const state = recordRatedMoves(playRatedGame(startRatingTest('club')), ['e4', 'e5']);
  assert.equal(playRatedGame(state), state);
  assert.deepEqual(state.current!.moves, ['e4', 'e5']);
});

test('a finished game counts once', () => {
  const finished = play(startRatingTest('club'), 1);
  assert.equal(finished.results.length, 1);
  assert.equal(finished.current, null);
  assert.equal(finishRatedGame(finished, 0), finished);
  assert.equal(recordRatedMoves(finished, ['e4']), finished);
});

test('even results against one opponent put the player at its rating', () => {
  const { low, high } = estimateRating(against(1500, [1, 0, 0.5, 0.5, 1, 0, 1, 0, 1, 0, 1, 0]));
  assert.ok(Math.abs((low + high) / 2 - 1500) < 40, `${low}–${high}`);
});

test('more games narrow the range', () => {
  const width = (games: number) => {
    const { low, high } = estimateRating(against(1500, Array.from({ length: games }, (_, index) => (index % 2 ? 1 : 0))));
    return high - low;
  };
  assert.ok(width(6) > width(10) && width(10) > width(20));
  assert.ok(width(6) >= 340 && width(6) <= 440, `six games: ${width(6)}`);
  assert.ok(width(20) >= 180 && width(20) <= 230, `twenty games: ${width(20)}`);
});

test('the 80% range contains the true rating about 80% of the time, even after a wrong self-assessment', () => {
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (const [level, truth] of [['beginner', 1300], ['casual', 1100], ['club', 1500], ['strong', 1450]] as const) {
    let covered = 0;
    const runs = 150;
    for (let run = 0; run < runs; run += 1) {
      let state = startRatingTest(level);
      for (let game = 0; game < FIRST_ESTIMATE_GAMES; game += 1) {
        state = playRatedGame(state);
        const expected = 1 / (1 + 10 ** ((state.current!.opponent - truth) / 400));
        state = finishRatedGame(state, random() < expected ? 1 : 0);
      }
      const { low, high } = estimateRating(state);
      if (truth >= low && truth <= high) covered += 1;
    }
    assert.ok(covered / runs >= 0.7, `${level} at ${truth}: ${covered}/${runs}`);
  }
});

test('the range is shown after six games, rounded to 50', () => {
  const scores = [1, 0, 1, 0, 1, 0] as Array<0 | 1>;
  assert.equal(describeEstimate(against(1500, scores.slice(0, FIRST_ESTIMATE_GAMES - 1))), null);
  const shown = describeEstimate(against(1500, scores))!;
  assert.equal(shown.kind, 'range');
  assert.equal(shown.low % 50, 0);
  assert.equal(shown.high % 50, 0);
  assert.ok(shown.low < 1500 && shown.high > 1500);
});

test('beyond the weakest and strongest opponents only one end is known', () => {
  const below = describeEstimate(against(lowest, [0, 0, 0, 0, 0, 0]))!;
  assert.equal(below.kind, 'below');
  assert.ok(below.high >= lowest - 200 && below.high < lowest + 200);
  const above = describeEstimate(against(highest, [1, 1, 1, 1, 1, 1]))!;
  assert.equal(above.kind, 'above');
  assert.ok(above.low > highest - 100);
});

test('the test survives a reload, with the game in progress', () => {
  const storage = memoryStorage();
  assert.equal(readRatingTest(storage), null);
  const state = recordRatedMoves(playRatedGame(play(startRatingTest('casual'), 1)), ['e4']);
  saveRatingTest(storage, state);
  assert.deepEqual(readRatingTest(storage), state);
  saveRatingTest(storage, null);
  assert.equal(readRatingTest(storage), null);
});

test('damaged or outdated entries are ignored', () => {
  const valid = playRatedGame(play(startRatingTest('casual'), 1));
  for (const damaged of [
    '{', '[]', 'null', JSON.stringify({ ...valid, version: 99 }), JSON.stringify({ ...valid, selfLevel: 'constructor' }),
    JSON.stringify({ ...valid, results: [{ opponent: 1500, score: 2 }] }),
    JSON.stringify({ ...valid, results: [{ opponent: 'x', score: 1 }] }),
  ]) assert.equal(readRatingTest(memoryStorage(damaged)), null, damaged);
  // An opponent that no longer exists, or broken moves, cost only the open game.
  for (const current of [{ opponent: 1351, playerColor: 'w', moves: [] }, { ...valid.current, moves: [1] }, { ...valid.current, playerColor: 'x' }]) {
    assert.deepEqual(readRatingTest(memoryStorage(JSON.stringify({ ...valid, current }))), { ...valid, current: null });
  }
  assert.equal(readRatingTest(null), null);
  assert.equal(readRatingTest({ ...memoryStorage(), getItem: () => { throw new Error('blocked'); } }), null);
  assert.equal(saveRatingTest(memoryStorage(), valid), true);
  assert.equal(saveRatingTest(null, valid), false);
  assert.equal(saveRatingTest({ ...memoryStorage(), setItem: () => { throw new Error('full'); } }, valid), false);
});

import { RATED_OPPONENTS, getRatedOpponent } from './ratedOpponents';

/**
 * The level test: games against computer opponents of known rating, each
 * chosen close to the player's estimated level, and the rating range that the
 * results support.
 */
export const RATING_TEST_KEY = 'rating-test';
const RATING_TEST_VERSION = 1;
export const FIRST_ESTIMATE_GAMES = 6;

/** Where a self-assessment starts the test. The results soon outweigh it. */
const SELF_LEVEL_RATINGS = { beginner: 600, casual: 1050, club: 1500, strong: 1950 } as const;
export type SelfLevel = keyof typeof SELF_LEVEL_RATINGS;
export const SELF_LEVELS = Object.keys(SELF_LEVEL_RATINGS) as SelfLevel[];

/** From the player's side: a loss, a draw or a win. */
export type RatedScore = 0 | 0.5 | 1;

export interface RatedGame {
  opponent: number;
  playerColor: 'w' | 'b';
  /** SAN moves from the standard start position. */
  moves: string[];
}

export interface RatingTest {
  version: number;
  selfLevel: SelfLevel;
  results: Array<{ opponent: number; score: RatedScore }>;
  /** The unfinished game, if any. */
  current: RatedGame | null;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const MAX_RATING = 3000;
const RATING_STEP = 10;
// Wide enough that a self-assessment 600 points off still leaves about 80%
// of the ranges correct after six games.
const SELF_LEVEL_DEVIATION = 500;

export const startRatingTest = (selfLevel: SelfLevel): RatingTest =>
  ({ version: RATING_TEST_VERSION, selfLevel, results: [], current: null });

/** The central 80% of the ratings that fit the results, under the Elo model. */
export function estimateRating({ selfLevel, results }: RatingTest): { low: number; high: number; mean: number } {
  const ratings = Array.from({ length: MAX_RATING / RATING_STEP + 1 }, (_, index) => index * RATING_STEP);
  const logWeights = ratings.map((rating) => results.reduce((sum, { opponent, score }) => {
    const expected = 1 / (1 + 10 ** ((opponent - rating) / 400));
    return sum + score * Math.log(expected) + (1 - score) * Math.log(1 - expected);
  }, -(((rating - SELF_LEVEL_RATINGS[selfLevel]) / SELF_LEVEL_DEVIATION) ** 2) / 2));
  const largest = Math.max(...logWeights);
  const weights = logWeights.map((weight) => Math.exp(weight - largest));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const quantile = (share: number): number => {
    let sum = 0;
    return ratings[weights.findIndex((weight) => (sum += weight) >= share * total)];
  };
  return {
    low: quantile(0.1),
    high: quantile(0.9),
    mean: ratings.reduce((sum, rating, index) => sum + rating * weights[index], 0) / total,
  };
}

export interface ShownEstimate {
  /** Beyond the weakest or strongest opponent only one end is known. */
  kind: 'range' | 'below' | 'above';
  low: number;
  high: number;
}

/** The range to show, or null while there are too few games. */
export function describeEstimate(test: RatingTest): ShownEstimate | null {
  if (test.results.length < FIRST_ESTIMATE_GAMES) return null;
  const { low, high } = estimateRating(test);
  const round = (rating: number): number => Math.round(rating / 50) * 50;
  const kind = low < RATED_OPPONENTS[0].rating ? 'below' : high > RATED_OPPONENTS.at(-1)!.rating ? 'above' : 'range';
  return { kind, low: round(low), high: round(high) };
}

/** Continues the unfinished game, or sets up one against the closest opponent. */
export function playRatedGame(test: RatingTest): RatingTest {
  if (test.current) return test;
  const { mean } = estimateRating(test);
  const { rating } = RATED_OPPONENTS.reduce((closest, opponent) =>
    (Math.abs(opponent.rating - mean) < Math.abs(closest.rating - mean) ? opponent : closest));
  return { ...test, current: { opponent: rating, playerColor: test.results.length % 2 === 0 ? 'w' : 'b', moves: [] } };
}

export const recordRatedMoves = (test: RatingTest, moves: string[]): RatingTest =>
  (test.current ? { ...test, current: { ...test.current, moves } } : test);

export const finishRatedGame = (test: RatingTest, score: RatedScore): RatingTest =>
  (test.current ? { ...test, results: [...test.results, { opponent: test.current.opponent, score }], current: null } : test);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isRatedGame = (value: unknown): value is RatedGame => isRecord(value)
  && getRatedOpponent(value.opponent) !== undefined
  && (value.playerColor === 'w' || value.playerColor === 'b')
  && Array.isArray(value.moves)
  && value.moves.every((move) => typeof move === 'string');

export function readRatingTest(storage: StorageLike | null): RatingTest | null {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(RATING_TEST_KEY) ?? 'null');
    if (!isRecord(stored)
      || stored.version !== RATING_TEST_VERSION
      || !SELF_LEVELS.includes(stored.selfLevel as SelfLevel)
      || !Array.isArray(stored.results)
      || !stored.results.every((result) => isRecord(result)
        && Number.isFinite(result.opponent) && [0, 0.5, 1].includes(result.score as number))
    ) return null;
    return { ...(stored as unknown as RatingTest), current: isRatedGame(stored.current) ? stored.current : null };
  } catch {
    return null;
  }
}

/** Saves the test, or removes it when `test` is null. False if nothing could be stored. */
export function saveRatingTest(storage: StorageLike | null, test: RatingTest | null): boolean {
  if (!storage) return false;
  try {
    if (test) storage.setItem(RATING_TEST_KEY, JSON.stringify(test));
    else storage.removeItem(RATING_TEST_KEY);
    return true;
  } catch {
    // The test still works in this tab when persistence is blocked.
    return false;
  }
}

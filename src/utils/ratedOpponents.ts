/** The range Stockfish's `UCI_Elo` accepts; it silently ignores other values. */
export const STOCKFISH_MIN_ELO = 1320;
export const STOCKFISH_MAX_ELO = 3190;

/**
 * How many positions a limited Stockfish searches for one move. It chooses its
 * weakened move at a low depth, but whatever it searches afterwards stays in
 * its hash table and makes the next moves better. A time limit would therefore
 * make the same Elo hundreds of points stronger on a fast device. The number is
 * small enough for a slow phone to finish long before its time limit.
 */
export const STOCKFISH_ELO_NODES = 50_000;

/** A computer opponent of known strength, for the level test. */
export interface RatedOpponent {
  readonly rating: number;
  readonly stockfishElo: number;
  /** The share of moves played by the easy level instead of Stockfish. */
  readonly easyMoveShare: number;
}

const stockfish = (rating: number): RatedOpponent => ({ rating, stockfishElo: rating, easyMoveShare: 0 });
const weakened = (rating: number, easyMoveShare: number): RatedOpponent =>
  ({ rating, stockfishElo: STOCKFISH_MIN_ELO, easyMoveShare });

/**
 * Steps of 150. The shares are measured, not guessed: see
 * research/rated-opponents.md. The list ends at 1950 because Stockfish is
 * clearly stronger than its `UCI_Elo` says at 2250.
 */
export const RATED_OPPONENTS: readonly RatedOpponent[] = [
  weakened(300, 0.93),
  weakened(450, 0.78),
  weakened(600, 0.64),
  weakened(750, 0.47),
  weakened(900, 0.35),
  weakened(1050, 0.23),
  weakened(1200, 0.11),
  ...[1350, 1500, 1650, 1800, 1950].map(stockfish),
];

export const getRatedOpponent = (rating: unknown): RatedOpponent | undefined =>
  RATED_OPPONENTS.find((opponent) => opponent.rating === rating);

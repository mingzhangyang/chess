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
  /** The `UCI_Elo` that plays at this rating. The two scales differ. */
  readonly stockfishElo: number;
  /** The share of moves played by the easy level instead of Stockfish. */
  readonly easyMoveShare: number;
}

const opponent = (rating: number, stockfishElo: number, easyMoveShare = 0): RatedOpponent =>
  ({ rating, stockfishElo, easyMoveShare });

/**
 * Steps of 150. The settings are measured, not guessed, and belong to this
 * version of Stockfish and STOCKFISH_ELO_NODES: see
 * research/rated-opponents.md. Saved results rely on the ratings, so another
 * version needs new settings for the same ratings.
 */
export const RATED_OPPONENTS: readonly RatedOpponent[] = [
  opponent(300, STOCKFISH_MIN_ELO, 0.93),
  opponent(450, STOCKFISH_MIN_ELO, 0.78),
  opponent(600, STOCKFISH_MIN_ELO, 0.64),
  opponent(750, STOCKFISH_MIN_ELO, 0.47),
  opponent(900, STOCKFISH_MIN_ELO, 0.35),
  opponent(1050, STOCKFISH_MIN_ELO, 0.23),
  opponent(1200, STOCKFISH_MIN_ELO, 0.11),
  opponent(1350, 1350),
  opponent(1500, 1500, 0.05),
  opponent(1650, 1580, 0.03),
  opponent(1800, 1770),
  opponent(1950, 2065),
];

export const getRatedOpponent = (rating: unknown): RatedOpponent | undefined =>
  RATED_OPPONENTS.find((opponent) => opponent.rating === rating);

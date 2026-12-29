/** Playful names for the computer opponent in single-player games. */
export const OPPONENT_NAMES = [
  'Bob',
  'HeyBob',
  'BobLovesFishing',
  'OnlineBob',
  'SirKnightsALot',
  'PawnStar',
  'CaptainCastle',
  'BishopBrunch',
  'RookieRuby',
  'QueenBee',
  'CheckMateyJoe',
  'GambitGary',
  'FianchettoFred',
  'EnPassantEmma',
  'TheRealMagnus',
  'SneakyBishop',
  'HungryHungryRook',
  'KnightOwl',
  'PawnToE4Pete',
  'ZugzwangZoe',
  'CoffeeAndCastling',
  'DrawOfferDave',
  'MrsPotatoPawn',
  'BlunderBuddy',
  'TacticalTofu',
] as const;

export function pickOpponentName(random: () => number = Math.random): string {
  const index = Math.min(OPPONENT_NAMES.length - 1, Math.floor(random() * OPPONENT_NAMES.length));
  return OPPONENT_NAMES[index];
}

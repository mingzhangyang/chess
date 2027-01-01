// Everything the site counts, by name. Only these names are ever stored, as
// totals per day, so nothing about a person or a room can end up in them.

/** The computer's levels. `rated` is the level test. */
export const COMPUTER_LEVELS = ['easy', 'medium', 'hard', 'expert', 'grandmaster', 'wcd', 'custom', 'rated'] as const;
/** What two sides play in a room. */
export const ROOM_GAME_KINDS = ['friends', 'random', 'agent-opponent', 'agent-coach', 'agent-watch'] as const;

/** What only the browser knows. It reports these, and nobody checks them. */
const BROWSER_COUNTERS = {
  // Once a week per browser.
  visit: ['new', 'returning'],
  device: ['phone', 'desktop'],
  language: ['en', 'zh', 'fr', 'es', 'ja'],
  'game-started': COMPUTER_LEVELS,
  'game-finished': COMPUTER_LEVELS,
  agent: ['copied'],
  // At most once per page load.
  feature: ['famous-watch', 'famous-practice', 'position-setup', 'tilted-board'],
  stockfish: ['fallback'],
} as const;

/** What the Worker and the rooms see for themselves. */
const SERVER_COUNTERS = {
  // Per player. Everyone who entered is matched, cancelled or dropped in the end.
  match: ['entered', 'matched', 'cancelled', 'dropped'],
  // Each once per game.
  agent: ['invited', 'joined', 'ten-moves'],
  // A game has started once both sides have moved.
  'game-started': ROOM_GAME_KINDS,
  'game-finished': ROOM_GAME_KINDS,
  feature: ['video-call'],
  // Players, in the middle of a game.
  connection: ['left', 'dropped', 'returned'],
  'client-error': [
    'uncaught-error', 'unhandled-rejection', 'render-failed',
    'game-room/local-media-failed', 'game-room/socket-unavailable',
    'game-room/offer-handling-failed', 'game-room/answer-handling-failed',
    'single-player-ai/worker-failed', 'single-player-ai/compute-request-failed', 'single-player-ai/backend-compute-failed',
    'single-player-ai/invalid-worker-request', 'single-player-ai/invalid-worker-message', 'single-player-ai/worker-message-failed',
    'other',
  ],
  'agent-error': [
    'invalid-code', 'not-joined', 'not-your-turn', 'moves-taken-back', 'illegal-move', 'empty-message',
    'game-over', 'game-not-running', 'rate-limited', 'room-unavailable', 'other',
  ],
} as const;

type Names<Groups extends Record<string, readonly string[]>> =
  { [Group in keyof Groups & string]: `${Group}/${Groups[Group][number]}` }[keyof Groups & string];

export type BrowserCounter = Names<typeof BROWSER_COUNTERS>;
export type UsageCounter = BrowserCounter | Names<typeof SERVER_COUNTERS>;

/** Counts by name. A name that is missing was not counted. */
export type UsageTotals = Partial<Record<UsageCounter, number>>;

const listNames = (groups: Record<string, readonly string[]>) =>
  Object.entries(groups).flatMap(([group, values]) => values.map((value) => `${group}/${value}`));

const browserNames = new Set(listNames(BROWSER_COUNTERS));
const serverNames = new Set(listNames(SERVER_COUNTERS));

export function isBrowserCounter(value: unknown): value is BrowserCounter {
  return typeof value === 'string' && browserNames.has(value);
}

/** The counter for an error that has a name. Names that are not known count together. */
export function errorCounter(group: 'client-error' | 'agent-error', name: string): UsageCounter {
  const counter = `${group}/${name}`;
  return (serverNames.has(counter) ? counter : `${group}/other`) as UsageCounter;
}

/** A browser has at most this much to report at once. */
export const MAX_COUNTERS_PER_REPORT = 5;

/** The day in UTC, such as "2027-01-06". */
export function dayOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The Monday of the week in UTC. It stands for the week. */
export function mondayOf(date: Date): string {
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return dayOf(new Date(date.getTime() - daysSinceMonday * 86_400_000));
}

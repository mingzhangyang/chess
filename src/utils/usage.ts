import { isBrowserCounter, mondayOf, type BrowserCounter } from '../../shared/usage';
import type { AppLanguage } from '../i18n/language';
import { getBrowserStorage } from './singlePlayerSavedGame';

/** The Monday of the week this browser last reported a visit in. */
const WEEK_STORAGE_KEY = 'usage-week';
const SMALL_SCREEN_PX = 768;

interface UsageReporterOptions {
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  now: () => Date;
  isOnline: () => boolean;
  send: (counters: BrowserCounter[]) => void;
}

/** Tells the Worker how often things happen that only the browser sees. Nothing it sends says who it was. */
export function createUsageReporter({ storage, now, isOnline, send }: UsageReporterOptions) {
  const counted = new Set<BrowserCounter>();

  const count = (...counters: BrowserCounter[]): void => {
    // What happens offline is not counted later either.
    if (isOnline()) {
      send(counters);
    }
  };

  return {
    count,
    /** Once per page load. */
    countOnce(counter: BrowserCounter): void {
      if (!counted.has(counter)) {
        counted.add(counter);
        count(counter);
      }
    },
    /** Once per week. Not at all if the browser cannot remember that it did. */
    reportVisit(device: 'phone' | 'desktop', language: AppLanguage): void {
      const week = mondayOf(now());
      try {
        const lastWeek = storage?.getItem(WEEK_STORAGE_KEY);
        if (!storage || lastWeek === week || !isOnline()) {
          return;
        }
        storage.setItem(WEEK_STORAGE_KEY, week);
        count(lastWeek ? 'visit/returning' : 'visit/new', `device/${device}`, `language/${language}`);
      } catch {
        // Storage is blocked or full.
      }
    },
  };
}

/** Global Privacy Control or Do Not Track. */
export function declinesCounting(nav: { globalPrivacyControl?: boolean; doNotTrack?: string | null }): boolean {
  return nav.globalPrivacyControl === true || nav.doNotTrack === '1';
}

export function deviceKind(isTouch: boolean, screen: { width: number; height: number }): 'phone' | 'desktop' {
  return isTouch && Math.min(screen.width, screen.height) < SMALL_SCREEN_PX ? 'phone' : 'desktop';
}

let reporter: ReturnType<typeof createUsageReporter> | null = null;

/** Nothing is counted until this has run, and nothing at all in a browser that asks not to be tracked. */
export function installUsageReporting(): void {
  if (declinesCounting(navigator)) {
    return;
  }
  reporter = createUsageReporter({
    storage: getBrowserStorage(),
    now: () => new Date(),
    isOnline: () => navigator.onLine,
    send: (counters) => {
      // `keepalive` lets the report outlive a page that is closing.
      void fetch('/api/usage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(counters),
        keepalive: true,
        credentials: 'omit',
      }).catch(() => undefined);
    },
  });
}

export function countUsage(counter: BrowserCounter): void {
  reporter?.count(counter);
}

export function countOnce(counter: BrowserCounter): void {
  reporter?.countOnce(counter);
}

export function reportVisit(language: AppLanguage): void {
  reporter?.reportVisit(deviceKind(window.matchMedia('(pointer: coarse)').matches, window.screen), language);
}

export interface ComputerGame {
  /** Goes up with each new game on the same board. */
  round: number;
  /** By both sides together. */
  moves: number;
  isFinished: boolean;
}

/** Counts each game once when both sides have moved and once at its end. One that is resumed has counted as started. */
export function createComputerGameCounter(
  count: (counter: BrowserCounter) => void,
  { moves, isFinished }: Omit<ComputerGame, 'round'>,
) {
  let counted = { round: 0, started: moves >= 2, finished: isFinished };

  return (level: string, game: ComputerGame): void => {
    if (game.round !== counted.round) {
      counted = { round: game.round, started: false, finished: false };
    }
    const countStep = (step: 'started' | 'finished') => {
      const counter = `game-${step}/${level}`;
      if (!counted[step] && isBrowserCounter(counter)) {
        counted[step] = true;
        count(counter);
      }
    };
    if (game.moves >= 2) countStep('started');
    if (game.isFinished && counted.started) countStep('finished');
  };
}

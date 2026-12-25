export const FAMOUS_PROGRESS_KEY = 'famous-games-progress';

/** Finished famous games by id, each with the most moves found at the first try. */
export type FamousProgress = Record<string, number>;

type ProgressStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function readFamousProgress(storage: ProgressStorage | null): FamousProgress {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(FAMOUS_PROGRESS_KEY) || '{}');
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored)
      .filter(([, score]) => Number.isInteger(score) && score >= 0));
  } catch {
    return {};
  }
}

export function saveFamousResult(storage: ProgressStorage | null, id: string, score: number): void {
  const progress = readFamousProgress(storage);
  try {
    storage?.setItem(FAMOUS_PROGRESS_KEY, JSON.stringify({ ...progress, [id]: Math.max(score, progress[id] ?? 0) }));
  } catch {
    // The game still works when persistence is blocked.
  }
}

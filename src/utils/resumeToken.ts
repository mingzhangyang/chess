import { isResumeToken } from '../../shared/realtimeProtocol';

type TokenStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Per tab, so two tabs in one browser can still play each other. */
export function getTabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** The secret that lets this tab reclaim its seat after a reload or a dropped connection. */
export function getResumeToken(roomId: string, storage: TokenStorage | null = getTabStorage()): string {
  const key = `room-token:${roomId}`;
  try {
    const stored = storage?.getItem(key);
    if (isResumeToken(stored)) {
      return stored;
    }
  } catch {
    // Storage can be blocked. The token then lasts until the page is closed.
  }

  const token = crypto.randomUUID();
  try {
    storage?.setItem(key, token);
  } catch {
    // See above.
  }
  return token;
}

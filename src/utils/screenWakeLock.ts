interface ScreenLock {
  released?: boolean;
  release: () => Promise<void>;
}

export interface ScreenWakeLockEnv {
  wakeLock?: { request: (type: 'screen') => Promise<ScreenLock> };
  isVisible: () => boolean;
  /** Returns a function that removes the listener. */
  onVisibilityChange: (callback: () => void) => () => void;
}

export function browserScreenWakeLockEnv(): ScreenWakeLockEnv | null {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return null;
  return {
    wakeLock: navigator.wakeLock,
    isVisible: () => document.visibilityState === 'visible',
    onVisibilityChange: (callback) => {
      document.addEventListener('visibilitychange', callback);
      return () => document.removeEventListener('visibilitychange', callback);
    },
  };
}

function dropLock(lock: ScreenLock) {
  if (lock.released) return;
  try {
    lock.release().catch(() => {});
  } catch {
    // Releasing an already-released lock must never break the page.
  }
}

/**
 * Keeps the screen from dimming until the returned function is called.
 * The browser drops the lock whenever the page is hidden, so it is asked
 * for again when the page comes back. Unsupported or refused requests
 * (old iOS home screen apps, low power mode) are ignored.
 */
export function holdScreenAwake(env: ScreenWakeLockEnv | null = browserScreenWakeLockEnv()): () => void {
  const wakeLock = env?.wakeLock;
  if (!env || !wakeLock) return () => {};

  let held = true;
  let lock: ScreenLock | null = null;
  let requesting = false;

  const acquire = async () => {
    if (!held || requesting || !env.isVisible() || (lock && !lock.released)) return;
    requesting = true;
    try {
      const granted = await wakeLock.request('screen');
      if (held) lock = granted;
      else dropLock(granted);
    } catch {
      // Refused: the game goes on with the usual screen timeout.
    } finally {
      requesting = false;
    }
  };

  const stopListening = env.onVisibilityChange(() => {
    if (env.isVisible()) void acquire();
  });
  void acquire();

  return () => {
    if (!held) return;
    held = false;
    stopListening();
    if (lock) dropLock(lock);
    lock = null;
  };
}

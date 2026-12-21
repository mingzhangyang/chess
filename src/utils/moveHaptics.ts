const KEY = 'chess:move-vibration';
let enabled: boolean | undefined;

export function canVibrate(): boolean {
  return typeof window !== 'undefined'
    && window.navigator.maxTouchPoints > 0
    && typeof window.navigator.vibrate === 'function';
}

export function isMoveVibrationEnabled(): boolean {
  if (enabled !== undefined) return enabled;
  try {
    return window.localStorage.getItem(KEY) === 'true';
  } catch {
    return false;
  }
}

export function setMoveVibrationEnabled(value: boolean) {
  enabled = value;
  try {
    window.localStorage.setItem(KEY, String(value));
  } catch {
    // The session preference still works if storage is blocked.
  }
}

export function vibrateOnMove() {
  if (!canVibrate() || !isMoveVibrationEnabled()) return;
  try {
    window.navigator.vibrate(12);
  } catch {
    // OS and browser restrictions must never interrupt a move.
  }
}

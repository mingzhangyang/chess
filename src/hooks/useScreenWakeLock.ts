import { useEffect } from 'react';
import { holdScreenAwake } from '../utils/screenWakeLock';

/** Keeps the screen on while `active` is true, such as during a game. */
export function useScreenWakeLock(active: boolean) {
  useEffect(() => (active ? holdScreenAwake() : undefined), [active]);
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { canVibrate, isMoveVibrationEnabled, setMoveVibrationEnabled, vibrateOnMove } from '../../src/utils/moveHaptics';

test('move vibration is opt-in, persistent, short, and safe when blocked', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const pulses: number[] = [];
  const saved = new Map<string, string>();
  const browser = {
    navigator: { maxTouchPoints: 1, vibrate: (ms: number) => pulses.push(ms) },
    localStorage: {
      getItem: (key: string) => saved.get(key),
      setItem: (key: string, value: string) => saved.set(key, value),
    },
  };
  try {
    assert.equal(canVibrate(), false);
    Object.defineProperty(globalThis, 'window', { configurable: true, value: browser });
    assert.equal(canVibrate(), true);
    assert.equal(isMoveVibrationEnabled(), false);
    vibrateOnMove();
    assert.deepEqual(pulses, []);
    setMoveVibrationEnabled(true);
    assert.equal(saved.get('chess:move-vibration'), 'true');
    vibrateOnMove();
    assert.deepEqual(pulses, [12]);
    browser.navigator.vibrate = () => { throw new Error('denied'); };
    assert.doesNotThrow(vibrateOnMove);
    browser.localStorage.setItem = () => { throw new Error('denied'); };
    setMoveVibrationEnabled(false);
    assert.equal(isMoveVibrationEnabled(), false);
    browser.navigator.maxTouchPoints = 0;
    assert.equal(canVibrate(), false);
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { holdScreenAwake, type ScreenWakeLockEnv } from '../../src/utils/screenWakeLock';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakeEnv(options: { visible?: boolean; refuse?: boolean } = {}) {
  let visible = options.visible ?? true;
  let listener: (() => void) | null = null;
  const locks: { released: boolean; release: () => Promise<void> }[] = [];
  let requests = 0;
  const env: ScreenWakeLockEnv = {
    wakeLock: {
      request: async () => {
        requests += 1;
        if (options.refuse) throw new Error('NotAllowedError');
        const lock = { released: false, release: async () => { lock.released = true; } };
        locks.push(lock);
        return lock;
      },
    },
    isVisible: () => visible,
    onVisibilityChange: (callback) => {
      listener = callback;
      return () => { listener = null; };
    },
  };
  return {
    env,
    locks,
    get requests() { return requests; },
    get listening() { return listener !== null; },
    setVisible(value: boolean) {
      visible = value;
      // The browser drops the lock itself when the page is hidden.
      if (!value) for (const lock of locks) lock.released = true;
      listener?.();
    },
  };
}

test('keeps the screen awake until released', async () => {
  const fake = fakeEnv();
  const release = holdScreenAwake(fake.env);
  await tick();
  assert.equal(fake.requests, 1);
  assert.equal(fake.locks[0].released, false);
  release();
  await tick();
  assert.equal(fake.locks[0].released, true);
  assert.equal(fake.listening, false);
});

test('asks again when the page comes back into view', async () => {
  const fake = fakeEnv();
  const release = holdScreenAwake(fake.env);
  await tick();
  fake.setVisible(false);
  await tick();
  assert.equal(fake.requests, 1);
  fake.setVisible(true);
  await tick();
  assert.equal(fake.requests, 2);
  assert.equal(fake.locks[1].released, false);
  release();
  await tick();
  assert.equal(fake.locks[1].released, true);
});

test('waits for a hidden page and drops a lock granted after release', async () => {
  const fake = fakeEnv({ visible: false });
  const release = holdScreenAwake(fake.env);
  await tick();
  assert.equal(fake.requests, 0);
  fake.setVisible(true);
  release();
  await tick();
  assert.equal(fake.requests, 1);
  assert.equal(fake.locks[0].released, true);
});

test('stays quiet when the browser refuses or has no wake lock', async () => {
  const refused = fakeEnv({ refuse: true });
  const release = holdScreenAwake(refused.env);
  await tick();
  assert.equal(refused.requests, 1);
  assert.doesNotThrow(release);

  const noApi = fakeEnv();
  const release2 = holdScreenAwake({ ...noApi.env, wakeLock: undefined });
  await tick();
  assert.equal(noApi.listening, false);
  assert.doesNotThrow(release2);

  assert.doesNotThrow(() => holdScreenAwake(null)());
});

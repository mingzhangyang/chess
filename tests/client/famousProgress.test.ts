import assert from 'node:assert/strict';
import test from 'node:test';
import { FAMOUS_PROGRESS_KEY, readFamousProgress, saveFamousResult } from '../../src/utils/famousProgress';

const memory = (initial?: string) => {
  const values = new Map<string, string>(initial === undefined ? [] : [[FAMOUS_PROGRESS_KEY, initial]]);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
};

test('a finished game is remembered with its best score', () => {
  const storage = memory();
  assert.deepEqual(readFamousProgress(storage), {});
  saveFamousResult(storage, 'opera-1858', 1);
  saveFamousResult(storage, 'immortal-1851', 0);
  assert.deepEqual(readFamousProgress(storage), { 'opera-1858': 1, 'immortal-1851': 0 });
  saveFamousResult(storage, 'opera-1858', 0);
  assert.equal(readFamousProgress(storage)['opera-1858'], 1);
  saveFamousResult(storage, 'opera-1858', 2);
  assert.equal(readFamousProgress(storage)['opera-1858'], 2);
});

test('damaged or blocked storage reads as no progress', () => {
  for (const raw of ['', '{', 'null', '[]', '7', '"x"']) assert.deepEqual(readFamousProgress(memory(raw)), {}, raw);
  assert.deepEqual(readFamousProgress(memory('{"a":1,"b":-1,"c":"2","d":1.5,"e":null}')), { a: 1 });
  assert.deepEqual(readFamousProgress(null), {});
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.deepEqual(readFamousProgress(blocked), {});
  assert.doesNotThrow(() => saveFamousResult(blocked, 'a', 1));
  assert.doesNotThrow(() => saveFamousResult(null, 'a', 1));
});

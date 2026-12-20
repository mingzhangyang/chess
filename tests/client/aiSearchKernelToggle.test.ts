import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTsSearchKernel, TS_SEARCH_KERNEL_STORAGE_KEY } from '../../src/utils/aiSearchKernelToggle';

class MemoryStorage {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

test('single-player TS defaults to independent with missing or invalid settings', () => {
  assert.equal(resolveTsSearchKernel('', null), 'independent');
  assert.equal(resolveTsSearchKernel('', new MemoryStorage()), 'independent');
  const storage = new MemoryStorage();
  storage.setItem(TS_SEARCH_KERNEL_STORAGE_KEY, 'something-else');
  assert.equal(resolveTsSearchKernel('?aiKernel=bogus', storage), 'independent');
});

test('a URL parameter turns the switch on or off and remembers it', () => {
  const storage = new MemoryStorage();
  assert.equal(resolveTsSearchKernel('?aiKernel=independent', storage), 'independent');
  assert.equal(storage.getItem(TS_SEARCH_KERNEL_STORAGE_KEY), 'independent');
  assert.equal(resolveTsSearchKernel('', storage), 'independent');
  assert.equal(resolveTsSearchKernel('?lang=en&aiKernel=default', storage), undefined);
  assert.equal(storage.getItem(TS_SEARCH_KERNEL_STORAGE_KEY), 'default');
  assert.equal(resolveTsSearchKernel('', storage), undefined);
  assert.equal(resolveTsSearchKernel('?aiKernel=bogus', storage), undefined);
  assert.equal(resolveTsSearchKernel('?aiKernel=independent', storage), 'independent');
  assert.equal(resolveTsSearchKernel('', storage), 'independent');
  // Without storage the URL still applies to this request.
  assert.equal(resolveTsSearchKernel('?aiKernel=independent', null), 'independent');
});

test('storage failures preserve the independent default and explicit URL overrides', () => {
  const throwing = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('quota'); },
  };
  assert.equal(resolveTsSearchKernel('', throwing), 'independent');
  assert.equal(resolveTsSearchKernel('?aiKernel=independent', throwing), 'independent');
  assert.equal(resolveTsSearchKernel('?aiKernel=default', throwing), undefined);
});

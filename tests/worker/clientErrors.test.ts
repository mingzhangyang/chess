import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../../worker/src/index';
import { recordUsage } from './usageHarness';

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as ExecutionContext;
const REPORT = { name: 'render-failed', message: 'boom', stack: 'Error: boom\n at x', page: '/zh/', build: '1' };

async function report(body: unknown, { method = 'POST', headers = {}, allowed = true }:
  { method?: string; headers?: Record<string, string>; allowed?: boolean } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const keys: string[] = [];
  const usage = recordUsage();
  const env = {
    ...usage.env,
    ALLOWED_ORIGINS: 'https://chess.example',
    CLIENT_ERROR_LIMIT: { limit: async ({ key }: { key: string }) => { keys.push(key); return { success: allowed }; } },
    ASSETS: { fetch: async () => new Response('asset') },
  } as any;
  const response = await app.fetch(new Request('https://chess.example/api/client-errors', {
    method,
    headers: { Origin: 'https://chess.example', 'Content-Length': String(text.length), 'User-Agent': 'Test/1',
      'CF-Connecting-IP': '192.0.2.1', ...headers },
    body: method === 'POST' ? text : undefined,
  }), env, ctx);
  return { response, keys, counted: usage.counted };
}

test('a browser error ends up in the Worker log', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  const { response, keys } = await report({ ...REPORT, extra: 'x' });
  assert.equal(response.status, 204);
  assert.deepEqual(log.mock.calls.map((call) => JSON.parse(call.arguments[0])),
    [{ event: 'client-error', ...REPORT, userAgent: 'Test/1' }]);
  assert.deepEqual(keys, ['192.0.2.1']);
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0].arguments), /192\.0\.2\.1/);
});

test('reports are refused when they are foreign, oversized, malformed or too many', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  assert.equal((await report(REPORT, { headers: { Origin: 'https://attacker.example' } })).response.status, 403);
  assert.equal((await report({ ...REPORT, stack: 'x'.repeat(9_000) })).response.status, 413);
  assert.equal((await report('not json')).response.status, 400);
  assert.equal((await report({ name: 5, message: 'x' })).response.status, 400);
  assert.equal((await report(REPORT, { method: 'GET' })).response.status, 405);
  assert.equal((await report(REPORT, { allowed: false })).response.status, 429);
  assert.equal(log.mock.callCount(), 0);
});

test('errors are counted by name, and only under names that are known', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  assert.deepEqual((await report(REPORT)).counted, ['client-error/render-failed']);
  assert.deepEqual((await report({ ...REPORT, name: 'game-room/socket-unavailable' })).counted, ['client-error/game-room/socket-unavailable']);
  assert.deepEqual((await report({ ...REPORT, name: 'Alice in ROOM-00001' })).counted, ['client-error/other']);
  assert.deepEqual((await report('not json')).counted, []);
  assert.deepEqual((await report(REPORT, { allowed: false })).counted, []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../../worker/src/index';
import { UsageDurableObject } from '../../worker/src/UsageDurableObject';
import { SUPPORTED_LANGUAGES } from '../../src/i18n/language';
import { STOCKFISH_LEVELS } from '../../src/utils/aiWorkerPolicy';
import { isBrowserCounter, mondayOf } from '../../shared/usage';
import { MockDurableObjectState } from './roomHarness';

const KEY = 'k'.repeat(64);
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as ExecutionContext;
const NOON = Date.parse('2027-01-06T12:00:00Z');

/** The Worker with a real counting object behind it. */
function createSite({ key = KEY as string | null, allowed = true } = {}) {
  const usage = new UsageDurableObject(new MockDurableObjectState() as unknown as DurableObjectState);
  const limitKeys: string[] = [];
  const env = {
    ALLOWED_ORIGINS: 'https://chess.example',
    ADMIN_KEY: key ?? undefined,
    USAGE_LIMIT: { limit: async ({ key: address }: { key: string }) => { limitKeys.push(address); return { success: allowed }; } },
    AGENT_CALL_LIMIT: { limit: async () => ({ success: true }) },
    ROOMS: { idFromName: () => ({}), get: () => ({ fetch: async () => Response.json({ error: 'illegal-move', state: {} }) }) },
    USAGE: {
      idFromName: (name: string) => ({ name }),
      get: () => ({ fetch: (input: string, init?: RequestInit) => usage.fetch(new Request(input, init)) }),
    },
  } as any;
  return {
    limitKeys,
    report(body: unknown, { headers = {}, method = 'POST' }: { headers?: Record<string, string>; method?: string } = {}) {
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      return app.fetch(new Request('https://chess.example/api/usage', {
        method,
        headers: {
          Origin: 'https://chess.example', 'Content-Length': String(text.length), 'CF-Connecting-IP': '192.0.2.1',
          'User-Agent': 'Mozilla/5.0 (iPhone)', ...headers,
        },
        body: method === 'POST' ? text : undefined,
      }), env, ctx);
    },
    callAgentTool(name: string, code: string) {
      return app.fetch(new Request('https://chess.example/mcp', {
        method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { code } } }),
      }), env, ctx);
    },
    read(query = '?from=2027-01-01&to=2027-01-31', authorization: string | null = `Bearer ${KEY}`, method = 'GET') {
      return app.fetch(new Request(`https://chess.example/api/admin/usage${query}`, {
        method, headers: authorization ? { Authorization: authorization } : {},
      }), env, ctx);
    },
    async days() {
      return (await (await this.read()).json() as { days: unknown }).days;
    },
  };
}

test('counts from browsers add up by day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  const site = createSite();
  assert.equal((await site.report(['visit/new', 'device/phone', 'language/zh'])).status, 204);
  await site.report(['visit/returning', 'device/phone', 'language/en']);
  t.mock.timers.tick(24 * 3_600_000);
  await site.report(['feature/tilted-board']);
  assert.deepEqual(await site.days(), {
    '2027-01-06': { 'visit/new': 1, 'device/phone': 2, 'language/zh': 1, 'visit/returning': 1, 'language/en': 1 },
    '2027-01-07': { 'feature/tilted-board': 1 },
  });
  assert.deepEqual(site.limitKeys, ['192.0.2.1', '192.0.2.1', '192.0.2.1']);
});

test('only the days asked for are read', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  const site = createSite();
  for (let day = 0; day < 4; day += 1) {
    await site.report(['visit/new']);
    t.mock.timers.tick(24 * 3_600_000);
  }
  const { days } = await (await site.read('?from=2027-01-07&to=2027-01-08')).json() as { days: object };
  assert.deepEqual(Object.keys(days), ['2027-01-07', '2027-01-08']);
  for (const query of ['', '?from=2027-01-07', '?from=x&to=2027-01-08']) {
    assert.equal((await site.read(query)).status, 400, query);
  }
});

test('a browser can add only to the counters on its list', async () => {
  const site = createSite();
  for (const body of [
    ['visit/Alice'], ['visit/new', 'made/up'], ['game-started/friends'], ['match/entered'], ['client-error/other'],
    [5], [], Array(9).fill('visit/new'), { 0: 'visit/new' }, 'not json', 'null',
  ]) {
    assert.equal((await site.report(body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(await site.days(), {});
});

test('foreign, oversized and too frequent reports are refused', async () => {
  const site = createSite();
  assert.equal((await site.report(['visit/new'], { headers: { Origin: 'https://attacker.example' } })).status, 403);
  assert.equal((await site.report(['visit/new'], { headers: { 'Content-Length': '90000' } })).status, 413);
  assert.equal((await site.report(['visit/new'], { method: 'GET' })).status, 405);
  assert.equal((await createSite({ allowed: false }).report(['visit/new'])).status, 429);
  assert.deepEqual(await site.days(), {});
});

test('crawlers that run the page do not count as visitors', async () => {
  const site = createSite();
  const response = await site.report(['visit/new'], {
    headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 6.0.1) Chrome/130 Mobile (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
  });
  assert.equal(response.status, 204);
  assert.deepEqual(await site.days(), {});
});

test('failed calls of agents are counted by their reason', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  const site = createSite();
  await site.callAgentTool('make_move', `ROOM123456.${'s'.repeat(32)}`);
  await site.callAgentTool('join_game', 'typo');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await site.days(), { '2027-01-06': { 'agent-error/illegal-move': 1, 'agent-error/invalid-code': 1 } });

  // One address cannot drive the counters up without end.
  const limited = createSite({ allowed: false });
  await limited.callAgentTool('join_game', 'typo');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await limited.days(), {});
});

test('the numbers need the key, and without one the address does not exist', async () => {
  const site = createSite();
  const response = await site.read();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal((await site.read(undefined, null)).status, 401);
  assert.equal((await site.read(undefined, 'Bearer wrong')).status, 401);
  assert.equal((await site.read(undefined, `Bearer ${'x'.repeat(64)}`)).status, 401);
  assert.equal((await site.read(undefined, undefined, 'POST')).status, 405);
  for (const key of [null, '']) {
    assert.equal((await createSite({ key }).read()).status, 404);
    assert.equal((await createSite({ key }).read(undefined, 'Bearer ')).status, 404);
  }
});

test('the list covers every language and every computer opponent of the app', () => {
  for (const language of SUPPORTED_LANGUAGES) assert.ok(isBrowserCounter(`language/${language}`), language);
  for (const level of ['easy', 'medium', 'hard', ...Object.keys(STOCKFISH_LEVELS)]) {
    assert.ok(isBrowserCounter(`game-started/${level}`), level);
    assert.ok(isBrowserCounter(`game-finished/${level}`), level);
  }
});

test('weeks begin on Monday in UTC', () => {
  assert.equal(mondayOf(new Date('2027-01-04T00:00:00Z')), '2027-01-04');
  assert.equal(mondayOf(new Date('2027-01-10T23:59:59Z')), '2027-01-04');
  assert.equal(mondayOf(new Date('2027-01-03T12:00:00Z')), '2026-12-28');
});

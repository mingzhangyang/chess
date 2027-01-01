import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../../worker/src/index';
import { TIME_CONTROLS, matchQueueId } from '../../shared/realtimeProtocol';
import { recordUsage } from './usageHarness';

const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as ExecutionContext;

function createEnv() {
  const calls: string[] = [];
  const assetRequests: string[] = [];
  const queues: string[] = [];
  const env = {
    MATCHMAKER: {
      idFromName: (name: string) => ({ name }),
      get: (id: { name: string }) => ({
        fetch: async () => {
          queues.push(id.name);
          return new Response(`queue:${id.name}`);
        },
      }),
    },
    ROOMS: {
      idFromName: (name: string) => ({ name }),
      get: (id: { name: string }) => ({
        fetch: async () => {
          calls.push(id.name);
          return new Response(`room:${id.name}`);
        },
      }),
    },
    ASSETS: {
      fetch: async (request: Request) => {
        const { pathname, search } = new URL(request.url);
        assetRequests.push(pathname);
        // Cloudflare serves /zh/index.html as /zh/ and redirects other spellings to it.
        const canonical = pathname.replace(/index\.html$/, '').replace(/\/(zh|fr|es|ja|privacy)$/, '/$1/');
        return canonical === pathname
          ? new Response('asset-response')
          : new Response(null, { status: 307, headers: { Location: canonical + search } });
      },
    },
  } as any;

  return { env, calls, queues, assetRequests };
}

test('rejects websocket origins outside the configured app origin', async () => {
  const { env, calls } = createEnv();

  const response = await app.fetch(
    new Request('https://example.test/api/ws/ROOM-00001', {
      headers: {
        Upgrade: 'websocket',
        Origin: 'https://attacker.example',
      },
    }),
    env,
    ctx,
  );

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'origin-not-allowed' });
  assert.deepEqual(calls, []);
});

test('allows websocket origins explicitly configured for a separate realtime host', async () => {
  const { env, calls } = createEnv();
  env.ALLOWED_ORIGINS = 'https://chess.example';

  const response = await app.fetch(
    new Request('https://realtime.example/api/ws/ROOM-00001', {
      headers: {
        Upgrade: 'websocket',
        Origin: 'https://chess.example',
      },
    }),
    env,
    ctx,
  );

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ['ROOM-00001']);
});

test('routes /api/ws/:roomId websocket upgrades to durable object', async () => {
  const { env, calls } = createEnv();

  const response = await app.fetch(
    new Request('https://example.test/api/ws/ROOM-00001', {
      headers: { Upgrade: 'websocket' },
    }),
    env,
    ctx,
  );

  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'room:ROOM-00001');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual(calls, ['ROOM-00001']);
});

test('players looking for an opponent get one queue per time control', async () => {
  const { env, calls, queues } = createEnv();
  const ids = ['', ...TIME_CONTROLS].map(matchQueueId);
  for (const id of ids) {
    // The client encodes the id as it does a room id.
    const response = await app.fetch(
      new Request(`https://example.test/ws/${encodeURIComponent(id)}`, { headers: { Upgrade: 'websocket' } }),
      env,
      ctx,
    );
    assert.equal(response.status, 200, id);
  }
  assert.deepEqual(queues, ids);
  assert.equal(new Set(ids).size, TIME_CONTROLS.length + 1);
  assert.deepEqual(calls, []);
});

test('unknown queues are refused, and queues check the origin and the upgrade like rooms do', async () => {
  const { env, calls, queues } = createEnv();
  const status = async (path: string, headers: Record<string, string>) =>
    (await app.fetch(new Request(`https://example.test/ws/${path}`, { headers }), env, ctx)).status;
  const known = encodeURIComponent(matchQueueId('5+3'));

  assert.equal(await status('match%3A1%2B0', { Upgrade: 'websocket' }), 400);
  assert.equal(await status('match%3A', { Upgrade: 'websocket' }), 400);
  assert.equal(await status(known, {}), 426);
  assert.equal(await status(known, { Upgrade: 'websocket', Origin: 'https://attacker.example' }), 403);
  assert.deepEqual([...calls, ...queues], []);
});

test('rejects /api/ws/:roomId requests without websocket upgrade header', async () => {
  const { env, calls } = createEnv();

  const response = await app.fetch(new Request('https://example.test/api/ws/ROOM-00002'), env, ctx);

  assert.equal(response.status, 426);
  assert.deepEqual(calls, []);
});

test('falls back to static assets for non-websocket paths', async () => {
  const { env } = createEnv();

  const response = await app.fetch(new Request('https://example.test/'), env, ctx);

  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'asset-response');
});

for (const page of ['/zh', '/fr', '/es', '/ja', '/privacy', '/zh/privacy', '/ja/privacy']) {
  test(`${page} reaches its page instead of redirecting forever`, async () => {
    const { env } = createEnv();
    let url = `https://example.test${page}?room=ABCDEFGHJK`;
    let response = await app.fetch(new Request(url), env, ctx);
    for (let hops = 0; response.status === 307 && hops < 3; hops += 1) {
      url = new URL(response.headers.get('Location')!, url).toString();
      response = await app.fetch(new Request(url), env, ctx);
    }
    assert.equal(response.status, 200);
    assert.equal(url, `https://example.test${page}/?room=ABCDEFGHJK`);
  });
}

function createMcpEnv(callsAllowed = Infinity) {
  const limitKeys: string[] = [];
  const roomCalls: { name: string; url: string; body: unknown }[] = [];
  const env = {
    ...recordUsage().env,
    USAGE_LIMIT: { limit: async () => ({ success: true }) },
    ALLOWED_ORIGINS: 'https://chess.example',
    AGENT_CALL_LIMIT: {
      limit: async ({ key }: { key: string }) => ({ success: limitKeys.push(key) <= callsAllowed }),
    },
    ROOMS: {
      idFromName: (name: string) => ({ name }),
      get: (id: { name: string }) => ({
        fetch: async (request: Request) => {
          roomCalls.push({ name: id.name, url: request.url, body: await request.json() });
          return Response.json({ state: { status: 'your_turn' } });
        },
      }),
    },
  } as any;
  return { env, roomCalls, limitKeys };
}

function mcpCall(headers: Record<string, string> = {}) {
  return new Request('https://chess.example/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'get_state', arguments: { code: `ROOM123456.${'s'.repeat(32)}` } },
    }),
  });
}

test('/mcp passes an agent call to the room on the internal agent path', async () => {
  const { env, roomCalls } = createMcpEnv();
  const response = await app.fetch(mcpCall(), env, ctx);
  assert.equal(response.status, 200);
  const body = await response.json() as { result: { structuredContent: unknown } };
  assert.deepEqual(body.result.structuredContent, { status: 'your_turn' });
  assert.deepEqual(roomCalls, [{
    name: 'ROOM123456',
    url: 'https://room/agent',
    body: { op: 'state', secret: 's'.repeat(32) },
  }]);
  assert.ok(response.headers.get('X-Content-Type-Options'));
});

test('/mcp refuses calls from other sites\' pages', async () => {
  const { env, roomCalls } = createMcpEnv();
  const response = await app.fetch(mcpCall({ Origin: 'https://attacker.example' }), env, ctx);
  assert.equal(response.status, 403);
  assert.equal(roomCalls.length, 0);
  assert.equal((await app.fetch(mcpCall({ Origin: 'https://chess.example' }), env, ctx)).status, 200);
});

test('room sockets never reach the agent path', async () => {
  const { env, calls } = createEnv();
  const response = await app.fetch(new Request('https://example.test/agent', { method: 'POST' }), env, ctx);
  assert.equal(calls.length, 0);
  assert.equal(await response.text(), 'asset-response');
});

test('/mcp limits the calls to rooms from one address, also within a batch', async () => {
  const { env, roomCalls, limitKeys } = createMcpEnv(2);
  const call = (id: number) => ({
    jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_state', arguments: { code: `ROOM12345${id}.${'s'.repeat(32)}` } },
  });
  const response = await app.fetch(new Request('https://chess.example/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7' },
    body: JSON.stringify([call(1), call(2), call(3), { jsonrpc: '2.0', id: 4, method: 'tools/list' }]),
  }), env, ctx);
  const answers = await response.json() as { result: { isError?: boolean; content?: { text: string }[] } }[];
  assert.deepEqual(answers.map((answer) => !!answer.result.isError), [false, false, true, false]);
  assert.match(answers[2].result.content![0].text, /Too many calls/);
  assert.equal(roomCalls.length, 2);
  assert.deepEqual(limitKeys, ['203.0.113.7', '203.0.113.7', '203.0.113.7']);
});

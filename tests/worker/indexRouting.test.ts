import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../../worker/src/index';
import { TIME_CONTROLS, matchQueueId } from '../../shared/realtimeProtocol';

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

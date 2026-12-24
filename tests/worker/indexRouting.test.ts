import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../../worker/src/index';

const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as ExecutionContext;

function createEnv() {
  const calls: string[] = [];
  const assetRequests: string[] = [];
  const env = {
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

  return { env, calls, assetRequests };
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

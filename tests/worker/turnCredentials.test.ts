import test from 'node:test';
import assert from 'node:assert/strict';
import { createIceServerProvider } from '../../worker/src/turnCredentials';
import { createRoom, findLastMessage, joinRoom, openSocket, sendTo } from './roomHarness';

const SECRETS = { TURN_KEY_ID: 'key-id', TURN_KEY_API_TOKEN: 'secret-token' };
const CLOUDFLARE_ANSWER = {
  iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
    {
      urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp',
        'turns:turn.cloudflare.com:5349?transport=tcp'],
      username: 'user',
      credential: 'pass',
    },
  ],
};

function fakeFetch(answer: () => Response | Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  return {
    calls,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return answer();
    }) as unknown as typeof fetch,
  };
}

test('short-lived credentials are requested with the secret key', async () => {
  const { fetch, calls } = fakeFetch(() => Response.json(CLOUDFLARE_ANSWER, { status: 201 }));
  const servers = await createIceServerProvider(SECRETS, fetch)(0);
  assert.equal(calls[0].url, 'https://rtc.live.cloudflare.com/v1/turn/keys/key-id/credentials/generate-ice-servers');
  assert.equal(new Headers(calls[0].init.headers).get('Authorization'), 'Bearer secret-token');
  assert.ok(JSON.parse(String(calls[0].init.body)).ttl <= 86_400);
  // Browsers block port 53, which only delays the connection.
  assert.deepEqual(servers, [
    { urls: ['stun:stun.cloudflare.com:3478'] },
    { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:5349?transport=tcp'],
      username: 'user', credential: 'pass' },
  ]);
});

test('a room reuses its credentials for a while', async () => {
  const { fetch, calls } = fakeFetch(() => Response.json(CLOUDFLARE_ANSWER, { status: 201 }));
  const getIceServers = createIceServerProvider(SECRETS, fetch);
  await Promise.all([getIceServers(0), getIceServers(1)]);
  await getIceServers(60_000);
  assert.equal(calls.length, 1);
  await getIceServers(3_600_000);
  assert.equal(calls.length, 2);
});

test('without keys nothing is requested, and failures are not remembered', async (t) => {
  const unused = fakeFetch(() => Response.json({}));
  assert.deepEqual(await createIceServerProvider({}, unused.fetch)(0), []);
  assert.equal(unused.calls.length, 0);

  const logged = t.mock.method(console, 'error', () => undefined);
  let healthy = false;
  const flaky = fakeFetch(() => healthy ? Response.json(CLOUDFLARE_ANSWER) : new Response('denied', { status: 401 }));
  const getIceServers = createIceServerProvider(SECRETS, flaky.fetch);
  assert.deepEqual(await getIceServers(0), []);
  assert.doesNotMatch(JSON.stringify(logged.mock.calls[0].arguments), /secret-token/);
  healthy = true;
  assert.equal((await getIceServers(1)).length, 2);

  const broken = fakeFetch(() => { throw new TypeError('offline'); });
  assert.deepEqual(await createIceServerProvider(SECRETS, broken.fetch)(0), []);
  const odd = fakeFetch(() => Response.json({ iceServers: 'none' }));
  assert.deepEqual(await createIceServerProvider(SECRETS, odd.fetch)(0), []);
});

test('only seated players receive relay credentials', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(CLOUDFLARE_ANSWER, { status: 201 }));
  const { room } = await createRoom(undefined, SECRETS);
  const player = await joinRoom(room, 'Alice');
  await joinRoom(room, 'Bob');
  const viewer = await joinRoom(room, 'Carol');
  const stranger = await openSocket(room);
  for (const session of [player, viewer, stranger]) await sendTo(room, session, 'request-ice-servers');
  await new Promise((resolve) => setImmediate(resolve));

  const answer = findLastMessage(player.client.incoming, 'ice-servers')!.payload as { iceServers: unknown[] };
  assert.equal(answer.iceServers.length, 2);
  assert.equal(findLastMessage(viewer.client.incoming, 'ice-servers'), undefined);
  assert.equal(findLastMessage(stranger.client.incoming, 'ice-servers'), undefined);
});

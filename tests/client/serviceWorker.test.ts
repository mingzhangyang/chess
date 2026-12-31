import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { injectPrecacheAssets, isPrecached } from '../../scripts/serviceWorkerPrecache';

const ORIGIN = 'https://chess.example';
const source = readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');

type FetchInit = { url: string; mode?: string; destination?: string; method?: string };

/** Runs the real script against in-memory caches and a scripted network. */
function startServiceWorker(script: string, network: (url: string) => Response | Promise<Response>) {
  const stores = new Map<string, Map<string, Response>>();
  const listeners = new Map<string, (event: unknown) => void>();
  const toUrl = (input: string | { url: string }) =>
    new URL(typeof input === 'string' ? input : input.url, ORIGIN).toString();
  const withoutSearch = (url: string) => url.split('?')[0];

  const openStore = (name: string) => {
    const entries = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, entries);
    return {
      async addAll(urls: string[]) {
        for (const url of urls) {
          const response = await network(toUrl(url));
          if (!response.ok) throw new TypeError(`addAll failed: ${url}`);
          entries.set(toUrl(url), response);
        }
      },
      async put(input: string | { url: string }, response: Response) {
        if (response.status === 206) throw new TypeError('Partial response');
        // Like a browser, storing a response consumes its body.
        const body = await response.arrayBuffer();
        entries.set(toUrl(input), new Response(body, { status: response.status, headers: response.headers }));
      },
    };
  };
  const caches = {
    // Opening a cache is I/O in a browser, so the page reads the body first.
    open: async (name: string) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return openStore(name);
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (input: string | { url: string }, options?: { ignoreSearch?: boolean }) => {
      const url = toUrl(input);
      for (const entries of stores.values()) {
        for (const [key, response] of entries) {
          if (key === url || (options?.ignoreSearch && withoutSearch(key) === withoutSearch(url))) {
            return response.clone();
          }
        }
      }
      return undefined;
    },
  };
  const self = {
    location: { href: `${ORIGIN}/sw.js?v=build1`, hostname: 'chess.example', origin: ORIGIN },
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
    registration: { unregister: async () => true },
  };
  vm.runInNewContext(script, {
    self, caches, URL, Response, Promise,
    fetch: async (input: string | { url: string }) => network(toUrl(input)),
  });

  const dispatch = async (type: string, extra: Record<string, unknown> = {}) => {
    const pending: Promise<unknown>[] = [];
    let responded: Promise<Response> | undefined;
    listeners.get(type)?.({
      ...extra,
      waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
      respondWith: (promise: Promise<Response>) => { responded = promise; },
    });
    const response = responded ? await responded : undefined;
    // The browser streams the body to the page as soon as respondWith settles.
    const body = response ? await response.text().catch(() => null) : null;
    await Promise.all(pending);
    return { response, body };
  };
  return {
    install: () => dispatch('install'),
    activate: () => dispatch('activate'),
    fetch: ({ url, mode = 'no-cors', destination = '', method = 'GET' }: FetchInit) =>
      dispatch('fetch', { request: { url: toUrl(url), mode, destination, method } }),
    cachedPaths: () => [...stores.values()].flatMap((entries) => [...entries.keys()].map((key) => key.slice(ORIGIN.length))).sort(),
  };
}

const offline = () => { throw new TypeError('Failed to fetch'); };

test('responses are stored even though the page starts reading them immediately', async () => {
  const worker = startServiceWorker(source, (url) => new Response(`body of ${url}`));

  const page = await worker.fetch({ url: '/fr/', mode: 'navigate' });
  const script = await worker.fetch({ url: '/assets/main-abcdefgh.js', destination: 'script' });

  assert.equal(page.body, `body of ${ORIGIN}/fr/`);
  assert.equal(script.body, `body of ${ORIGIN}/assets/main-abcdefgh.js`);
  assert.deepEqual(worker.cachedPaths(), ['/assets/main-abcdefgh.js', '/fr/']);
});

test('the first visit installs everything the app needs to start offline', async () => {
  const assets = ['/assets/main-abcdefgh.js', '/assets/main-abcdefgh.css', '/assets/stockfish-abcdefgh.wasm'];
  let online = true;
  const worker = startServiceWorker(injectPrecacheAssets(source, assets), (url) =>
    online ? new Response(`body of ${url}`) : offline());

  await worker.install();
  await worker.activate();
  online = false;

  assert.equal((await worker.fetch({ url: '/', mode: 'navigate' })).body, `body of ${ORIGIN}/`);
  for (const asset of assets) {
    assert.equal((await worker.fetch({ url: asset })).body, `body of ${ORIGIN}${asset}`);
  }
});

test('an unvisited page or a link with a query falls back to the cached app shell', async () => {
  let online = true;
  const worker = startServiceWorker(source, (url) => online ? new Response(`body of ${url}`) : offline());
  await worker.install();
  online = false;

  assert.equal((await worker.fetch({ url: '/?room=ABCDEFGHJK', mode: 'navigate' })).body, `body of ${ORIGIN}/`);
  assert.equal((await worker.fetch({ url: '/zh/', mode: 'navigate' })).body, `body of ${ORIGIN}/`);
});

test('navigations are cached once per page, not once per query string', async () => {
  const worker = startServiceWorker(source, (url) => new Response(url));
  await worker.fetch({ url: '/?room=AAAAAAAAAA', mode: 'navigate' });
  await worker.fetch({ url: '/?room=BBBBBBBBBB', mode: 'navigate' });
  assert.deepEqual(worker.cachedPaths(), ['/']);
});

test('errors, partial audio, APIs and writes are never cached', async () => {
  const worker = startServiceWorker(source, (url) =>
    new Response('x', { status: url.endsWith('.wav') ? 206 : url.includes('missing') ? 404 : 200 }));
  await worker.fetch({ url: '/check.wav', destination: 'audio' });
  await worker.fetch({ url: '/assets/missing.js', destination: 'script' });
  await worker.fetch({ url: '/api/health' });
  await worker.fetch({ url: '/assets/a.js', destination: 'script', method: 'POST' });
  assert.deepEqual(worker.cachedPaths(), []);
});

test('only the pieces of the default material are downloaded ahead of use', () => {
  assert.ok(isPrecached('main-97_BdM8x.js'));
  assert.ok(isPrecached('stockfish-DjC3feD2.wasm'));
  assert.ok(isPrecached('ivory-wK-Dq2x91ab.webp'));
  assert.ok(!isPrecached('jade-wK-Dq2x91ab.webp'));
});

test('the precache list can only be injected into the expected placeholder', () => {
  assert.throws(() => injectPrecacheAssets('no placeholder here', ['/a.js']), /placeholder/);
});

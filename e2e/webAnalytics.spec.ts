import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectPiece, move } from './helpers';

const SCRIPT_URL = 'https://static.cloudflareinsights.com/beacon.min.js/v0123456789abcdef';

// The real script waits for the page to load and posts to this address too.
const SCRIPT = `
  window.visitScriptRan = true;
  navigator.sendBeacon('/cdn-cgi/rum', new Blob(['{}'], { type: 'application/json' }));
`;

/** Adds the script to every page, as Cloudflare does in production. `load` answers the request for it. */
async function injectScript(context: BrowserContext, load: 'works' | 'fails') {
  const seen = { scripts: 0, referers: [] as (string | undefined)[] };
  await context.route((url) => url.hostname === 'chess.localhost', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch();
    const tag = `<script type="module" src="${SCRIPT_URL}" crossorigin="anonymous"></script>`;
    await route.fulfill({ response, body: (await response.text()).replace('</body>', `${tag}</body>`) });
  });
  await context.route(SCRIPT_URL, (route) => {
    seen.scripts += 1;
    return load === 'fails' ? route.abort() : route.fulfill({
      body: SCRIPT,
      contentType: 'text/javascript',
      headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
    });
  });
  await context.route('**/cdn-cgi/rum', async (route) => {
    seen.referers.push((await route.request().allHeaders()).referer);
    await route.fulfill({ status: 204 });
  });
  return seen;
}

async function playStockfish(page: Page) {
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.locator('input[name="difficulty"][value="expert"]').check();
  await page.getByRole('button', { name: 'Start Game' }).click();
  await move(page, 'e2', 'e4');
  await expectPiece(page, 'e4');
  await expect(page.getByRole('status').filter({ hasText: 'Your turn' }).first()).toBeAttached({ timeout: 20_000 });
}

// Requests that pass through the service worker would miss the routes above.
test.use({ serviceWorkers: 'block' });

test('the script of Cloudflare Web Analytics runs, and no request tells it the room', async ({ page, context }) => {
  const seen = await injectScript(context, 'works');
  await page.goto('/?room=ABCDEFGH23');
  await expect.poll(() => seen.referers).toEqual(['http://chess.localhost:8787/']);
  await page.goto('/');
  await playStockfish(page);
  expect(await context.cookies()).toEqual([]);
});

test('a page whose script is blocked on the way plays on', async ({ page, context }) => {
  const seen = await injectScript(context, 'fails');
  await page.goto('/');
  await expect.poll(() => seen.scripts).toBe(1);
  await playStockfish(page);
});

test('the script is not even requested with Global Privacy Control', async ({ page, context }) => {
  const seen = await injectScript(context, 'works');
  await context.setExtraHTTPHeaders({ 'Sec-GPC': '1' });
  for (const path of ['/', '/privacy/']) {
    const refused = page.waitForEvent('console', (message) => message.text().includes(SCRIPT_URL));
    await page.goto(path);
    await refused;
    expect(await page.evaluate(() => 'visitScriptRan' in window)).toBe(false);
  }
  expect(seen).toEqual({ scripts: 0, referers: [] });
});

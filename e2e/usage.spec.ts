import { expect, test, type Page } from '@playwright/test';
import { expectPiece, joinAs, move } from './helpers';

/** What the page reports to be counted, in order. */
function collectCounts(page: Page): string[] {
  const counted: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/usage') counted.push(...request.postDataJSON());
  });
  return counted;
}

async function playComputer(page: Page, level: string) {
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.locator(`input[name="difficulty"][value="${level}"]`).check();
  await page.getByRole('button', { name: 'Start Game' }).click();
  await move(page, 'e2', 'e4');
  await expectPiece(page, 'e4');
  await expect(page.getByRole('status').filter({ hasText: 'Your turn' }).first()).toBeAttached({ timeout: 20_000 });
}

test('what only the browser sees is counted, and the browser remembers only the week', async ({ page, context }) => {
  const counted = collectCounts(page);
  await page.goto('/');
  await expect.poll(() => counted).toEqual(['visit/new', 'device/desktop', 'language/en']);
  await page.reload();
  await playComputer(page, 'easy');
  await expect.poll(() => counted.slice(3)).toEqual(['game-started/easy']);
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('usage-week'))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test('a browser with Global Privacy Control reports nothing', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }));
  const counted = collectCounts(page);
  await page.goto('/');
  await playComputer(page, 'easy');
  expect(counted).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('usage-week'))).toBeNull();
});

test('without Stockfish the built-in engine plays, which is counted, and play goes on while counting fails', async ({ page }) => {
  await page.route('**/*.wasm', (route) => route.abort());
  await page.route('**/api/usage', (route) => route.abort());
  const counted = collectCounts(page);
  await page.goto('/');
  await playComputer(page, 'expert');
  await expect.poll(() => counted).toContain('stockfish/fallback');
});

test('the owner reads the totals of the day with the key', async ({ page, browser, request }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const bob = await (await browser.newContext()).newPage();
  await bob.goto(page.url());
  await joinAs(bob, 'Bob');
  await move(page, 'e2', 'e4');
  await expectPiece(bob, 'e4');
  await move(bob, 'e7', 'e5');
  await expectPiece(page, 'e5');

  const today = new Date().toISOString().slice(0, 10);
  const address = `/api/admin/usage?from=${today}&to=${today}`;
  expect((await request.get(address)).status()).toBe(401);
  await expect.poll(async () => {
    const response = await request.get(address, { headers: { Authorization: `Bearer ${process.env.E2E_ADMIN_KEY}` } });
    return (await response.json()).days[today]?.['game-started/friends'] ?? 0;
  }).toBeGreaterThan(0);
});

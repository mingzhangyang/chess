import { expect, test } from '@playwright/test';
import { expectPiece, joinAs, move } from './helpers';

test('the computer answers a move', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Vs Computer' }).click();
  await page.locator('form button[type=submit]').click();
  await move(page, 'e2', 'e4');
  await expectPiece(page, 'e4');
  const moves = page.getByRole('log', { name: 'Move history' }).getByRole('button');
  await expect(moves).toHaveCount(2, { timeout: 20_000 });
});

test('after one visit the app works offline', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active?.state === 'activated');
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Vs Computer' }).click();
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('[data-board-cell="e2"]')).toBeVisible();
});

for (const [path, language] of [['/zh/', 'zh-CN'], ['/fr/', 'fr'], ['/es/', 'es'], ['/ja/', 'ja']]) {
  test(`${path} and its privacy page open in their language`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('#userName')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${language}`));
    await page.goto(`${path}privacy/`);
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${language}`));
  });
}

test('licenses of third-party software are published', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Open-source licenses' }).click();
  await expect(page.locator('body')).toContainText('stockfish.wasm 0.10.0');
  await expect(page.locator('body')).toContainText('GNU GENERAL PUBLIC LICENSE');
});

test('a crash shows a way out and is reported without the room id', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Time control').selectOption('3+2');
  await joinAs(page, 'Alice');
  const roomId = new URL(page.url()).searchParams.get('room')!;

  await expect(page.getByRole('timer')).toHaveCount(2);
  await page.locator('[data-board-cell="e2"]').click();

  const reported = page.waitForRequest('**/api/client-errors');
  // The clocks round up while rendering.
  await page.evaluate(() => {
    Math.ceil = () => { throw new Error(`broken at ${window.location.href}`); };
  });
  await page.locator('[data-board-cell="e4"]').click();
  await expect(page.getByRole('alert')).toContainText('Something went wrong');

  const request = await reported;
  expect(request.postDataJSON()).toMatchObject({ page: '/' });
  expect(request.postData()).toContain('broken at');
  expect(request.postData()).not.toContain(roomId);
  expect((await request.response())!.status()).toBe(204);

  await page.screenshot({ path: test.info().outputPath('crash.png') });
  await page.getByRole('button', { name: 'Back to lobby' }).click();
  await expect(page.locator('#userName')).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

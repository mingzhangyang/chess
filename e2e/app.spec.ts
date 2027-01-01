import { expect, test } from '@playwright/test';
import { expectPiece, joinAs, move, pickTimeControl } from './helpers';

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

for (const viewport of [{ width: 360, height: 640 }, { width: 1280, height: 720 }]) {
  test(`every way to start an online game is in view at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const path of ['/', '/zh/', '/fr/', '/es/', '/ja/']) {
      await page.goto(path);
      for (const button of await page.locator('form .grid button').all()) await expect(button, path).toBeInViewport({ ratio: 1 });
      await expect(page.locator('form .grid button')).toHaveCount(2);
    }
  });
}

test('a name is required, and a room can be joined by its id', async ({ page: alice, browser }) => {
  await alice.goto('/');
  await alice.getByRole('button', { name: 'Find an opponent' }).click();
  await expect(alice.getByLabel('Your name')).toBeFocused();
  await alice.getByLabel('Your name').fill('   ');
  await alice.getByRole('button', { name: 'Create Room' }).click();
  await expect(alice.getByLabel('Your name')).toBeVisible();
  await joinAs(alice, 'Alice');
  const roomId = new URL(alice.url()).searchParams.get('room')!;

  const context = await browser.newContext({ locale: 'en-US' });
  const bob = await context.newPage();
  await bob.goto('/');
  await bob.getByRole('button', { name: 'I have a room ID' }).click();
  await expect(bob.getByLabel('Room ID')).toBeFocused();
  await expect(bob.locator('input[name="time-control"]')).toHaveCount(0);
  await bob.keyboard.type(roomId.toLowerCase());
  await joinAs(bob, 'Bob');
  expect(new URL(bob.url()).searchParams.get('room')).toBe(roomId);
  await expect(alice.locator('[data-player="b"]')).toContainText('Bob');
  await context.close();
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

test('the privacy pages have the theme of the app', async ({ page }) => {
  const paths = ['', '/zh', '/fr', '/es', '/ja'].map((language) => `${language}/privacy/`);
  await page.goto('/');
  for (const theme of ['dark', 'light']) {
    await page.evaluate((chosen) => localStorage.setItem('app-theme', chosen), theme);
    for (const path of paths) {
      await page.goto(path);
      await expect(page.locator('body')).toHaveCSS('background-color', theme === 'dark' ? 'rgb(14, 20, 18)' : 'rgb(233, 236, 228)');
    }
  }
});

test('licenses of third-party software are published', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Open-source licenses' }).click();
  await expect(page.locator('body')).toContainText('stockfish 19.0.2');
  await expect(page.locator('body')).toContainText('GNU GENERAL PUBLIC LICENSE');
});

test('a crash shows a way out and is reported without the room id', async ({ page }) => {
  await page.goto('/');
  await pickTimeControl(page, '3+2');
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

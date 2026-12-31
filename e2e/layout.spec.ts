import { expect, test } from '@playwright/test';
import { move } from './helpers';

test('the lobby board plays a famous game, can be paused, and previews what the player is about to pick', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  const board = page.locator('.showcase');
  const lastMove = board.locator('.showcase-last-move');
  await expect(lastMove).toHaveCount(2);
  await board.getByRole('button', { name: 'Pause' }).click();
  const caption = await board.locator('figcaption').innerText();
  await page.waitForTimeout(1_600);
  expect(await board.locator('figcaption').innerText()).toBe(caption);

  await page.getByRole('button', { name: 'Famous Games' }).click();
  await page.locator('[data-famous-game="immortal-1851"]').hover();
  await expect(board).toContainText('Kieseritzky');
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.getByLabel('Starting position').selectOption('rook-lucena');
  await expect(board).toContainText('Lucena position');
  await expect(board.locator('.showcase-piece')).toHaveCount(5);
});

test('with reduced motion the lobby board stands still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.showcase').getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

test('a phone does not load the lobby board', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.locator('#userName')).toBeVisible();
  // The service worker fetches every file on its own; only the page counts here.
  expect(await page.evaluate(() => performance.getEntriesByType('resource').filter(({ name }) => name.includes('LobbyShowcase')).length)).toBe(0);
  await expect(page.locator('.showcase')).toHaveCount(0);
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.getByLabel('Starting position').selectOption('rook-lucena');
  await expect(page.locator('[data-mini-board]')).toBeVisible();
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
  test(`the whole sidebar is in view at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.getByRole('button', { name: 'vs Computer' }).click();
    await page.locator('form button[type=submit]').click();
    await move(page, 'e2', 'e4');
    await expect(page.getByText('Saved on this device')).toBeVisible();
    for (const name of ['Undo Move', 'Reset Game', 'Leave Game']) {
      await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    }
    await expect(page.getByRole('log', { name: 'Move history' }).getByRole('button', { name: 'e4' })).toBeInViewport({ ratio: 1 });
    // The drawer's close button belongs to phones.
    await expect(page.getByRole('button', { name: 'Hide Controls' })).toBeHidden();
  });
}

test('nothing is wider than a small phone, in any language', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ['/', '/zh/', '/fr/', '/es/', '/ja/']) {
    await page.goto(path);
    for (const tab of [0, 1, 2, 3]) {
      const button = page.locator('.lobby-tabs button').nth(tab);
      await button.click();
      expect(await button.evaluate((element) => element.scrollWidth - element.clientWidth), `${path} label ${tab}`).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} tab ${tab}`).toBeLessThanOrEqual(320);
    }
  }
  // The app remembers the last language.
  await page.goto('/');
  await page.locator('#userName').fill('Alice');
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('[data-board-cell="e2"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

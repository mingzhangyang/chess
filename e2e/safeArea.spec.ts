import { expect, test, type Locator, type Page } from '@playwright/test';
import { joinAs, move } from './helpers';

// An iPhone with a notch and a home indicator.
const PORTRAIT = { top: 47, right: 0, bottom: 34, left: 0 };
const LANDSCAPE = { top: 0, right: 47, bottom: 21, left: 47 };

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function setInsets(page: Page, insets: typeof PORTRAIT): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setSafeAreaInsetsOverride' as never, { insets } as never);
}

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const { x, y, width, height } = (await locator.boundingBox())!;
  return { top: y, bottom: y + height, left: x, right: x + width };
}

const strip = (page: Page) => page.locator('.move-strip');

const rooms: Record<string, (page: Page) => Promise<void>> = {
  'against the computer': async (page) => {
    await page.getByRole('button', { name: 'vs Computer' }).click();
    await page.locator('form button[type=submit]').click();
  },
  'with a friend': async (page) => joinAs(page, 'Alice'),
  'watching a famous game': async (page) => {
    await page.getByRole('button', { name: 'Famous Games' }).click();
    await page.getByRole('button', { name: /Opera Game/ }).click();
  },
  'guessing a famous game': async (page) => {
    await rooms['watching a famous game'](page);
    await page.getByRole('button', { name: 'Guess the moves' }).click();
  },
};

for (const [name, enter] of Object.entries(rooms)) {
  test(`${name}: the moves sit between the board and the buttons, clear of the screen edges`, async ({ page }) => {
    await setInsets(page, PORTRAIT);
    await page.goto('/');
    await enter(page);
    // The board settles once its size is known.
    await expect.poll(async () => (await page.locator('.chess-board-frame').boundingBox())?.width ?? 0).toBeGreaterThan(250);
    const upper = await box(page.locator('.board-player').first());
    const lower = await box(page.locator('.board-player').last());
    const moves = await box(strip(page));
    const buttons = await box(page.locator('.mobile-quick-actions button').first());
    expect(upper.top).toBeGreaterThanOrEqual(PORTRAIT.top);
    expect(moves.top).toBeGreaterThanOrEqual(lower.bottom);
    expect(moves.bottom).toBeLessThan(buttons.top);
    expect(buttons.bottom).toBeLessThanOrEqual(844 - PORTRAIT.bottom);
    // Nothing in the flow of the room starts under the status bar.
    const highest = await page.locator('.portrait-app-content > *').evaluate((room) => Math.min(
      ...[...room.children].filter(child => getComputedStyle(child).position === 'static' && child.clientHeight > 1)
        .map(child => child.getBoundingClientRect().top)));
    expect(highest).toBeGreaterThanOrEqual(PORTRAIT.top);
  });
}

test('the lobby starts below the status bar and does not scroll because of it', async ({ page }) => {
  // Tall enough for the whole form.
  await page.setViewportSize({ width: 430, height: 932 });
  await setInsets(page, PORTRAIT);
  await page.goto('/');
  expect((await box(page.locator('.lobby-logo').first())).top).toBeGreaterThanOrEqual(PORTRAIT.top);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(932);
});

test('sideways, the notch and the home indicator cover nothing', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await setInsets(page, LANDSCAPE);
  await page.goto('/');
  await rooms['with a friend'](page);
  await move(page, 'e2', 'e4');
  expect((await box(page.locator('.portrait-app-content > * > [data-focus-hide]').first())).left).toBeGreaterThanOrEqual(LANDSCAPE.left);
  const chat = await box(page.getByRole('button', { name: 'Open chat' }).last());
  expect(chat.right).toBeLessThanOrEqual(844 - LANDSCAPE.right);
  expect(chat.bottom).toBeLessThanOrEqual(390 - LANDSCAPE.bottom);
  expect((await box(page.locator('.board-player').last())).bottom).toBeLessThanOrEqual(390 - LANDSCAPE.bottom);
});

test('on a small phone held sideways the moves stay beside the board', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await page.goto('/');
  await rooms['against the computer'](page);
  await expect.poll(async () => (await page.locator('.chess-board-frame').boundingBox())?.width ?? 0).toBeGreaterThan(250);
  const moves = await box(strip(page));
  const board = await box(page.locator('.chess-board-frame'));
  expect(moves.right).toBeLessThanOrEqual(board.left);
  expect(moves.bottom).toBeLessThanOrEqual(375);
});

test('focus mode gives the room of the moves to the board', async ({ page }) => {
  await page.goto('/');
  await rooms['against the computer'](page);
  await page.getByRole('button', { name: 'Focus mode' }).click();
  await expect(strip(page)).toHaveCount(0);
  const exit = await box(page.getByRole('button', { name: 'Exit focus' }));
  expect((await box(page.locator('.board-player').last())).bottom).toBeLessThanOrEqual(exit.top);
});

test('selecting a piece on the edge keeps the letter of its file readable', async ({ page }) => {
  await page.goto('/');
  await rooms['against the computer'](page);
  const letter = page.locator('[data-square="g1"]').getByText('g', { exact: true });
  await expect(letter).toHaveCSS('z-index', 'auto');
  await page.locator('[data-board-cell="g1"]').click();
  await expect(letter).toHaveCSS('z-index', '1');
});

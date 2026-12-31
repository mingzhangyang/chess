import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import { expectPiece, move } from './helpers';

// Requests that a service worker answers never reach page.route.
test.use({ serviceWorkers: 'block' });

const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];

const seeTilted = (page: Page, material: string) => page.addInitScript(
  saved => localStorage.setItem('chess.boardAppearance', saved), JSON.stringify({ view: 'tilted', material }));

async function startTiltedGame(page: Page, reply: string, material = 'ivory') {
  await page.route('**/chessAiWorker*', route => route.fulfill({
    contentType: 'text/javascript',
    headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' },
    body: `self.onmessage = ({ data }) => data.type === 'compute-best-move' && setTimeout(() => self.postMessage({
      type: 'best-move-result', requestId: data.requestId, fen: data.fen, bestMove: '${reply}' }), 100);`,
  }));
  await seeTilted(page, material);
  await page.goto('/');
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('[data-board-view="tilted"] [data-board-cell="e2"]')).toBeVisible();
}

const box = async (locator: Locator) => (await locator.boundingBox())!;

test('the 2.5D view is chosen in the settings and kept', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.locator('form button[type=submit]').click();
  const board = page.getByRole('region', { name: 'Chess board' });
  const flat = await box(board);
  expect(Math.abs(flat.width - flat.height)).toBeLessThan(2);

  await page.getByText('Board appearance').click();
  await page.getByRole('button', { name: '2.5D' }).click();
  await expect(board).toHaveAttribute('data-board-view', 'tilted');
  await expect.poll(async () => { const { width, height } = await box(board); return height / width; }).toBeLessThan(0.9);
  // The pieces of this view differ in what they are made of, not in their shapes.
  await expect(page.getByRole('button', { name: 'Modern' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ivory' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Jade' }).click();
  await expect(page.locator('[data-board-cell] image[href*="jade-"]')).toHaveCount(32);

  await page.reload();
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.locator('form button[type=submit]').click();
  await expect(board).toHaveAttribute('data-board-view', 'tilted');
  await expect(page.locator('[data-board-cell] image[href*="jade-"]')).toHaveCount(32);
});

test('pieces whose picture cannot be loaded are shown in the default material', async ({ page }) => {
  await page.route('**/brass-bN*', route => route.abort());
  await startTiltedGame(page, 'Nf6', 'brass');
  await expect(page.locator('[data-piece="bN"] image[href*="ivory-bN"]')).toHaveCount(2);
  await expect(page.locator('[data-board-cell] image[href*="brass-"]')).toHaveCount(30);
});

test('pieces to choose from look like those on the board', async ({ page }) => {
  await seeTilted(page, 'jade');
  await page.goto('/');
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.getByRole('button', { name: 'Set up a position' }).click();
  await expect(page.getByRole('button', { name: 'Black king', exact: true }).locator('img')).toHaveAttribute('src', /jade-bK/);

  await page.goto('/?fen=4k3/1P6/8/8/8/8/8/4K3_w_-_-_0_1');
  await page.getByRole('button', { name: 'Play the computer from here' }).click();
  await page.locator('form button[type=submit]').click();
  await move(page, 'b7', 'b8');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Queen' }).locator('img')).toHaveAttribute('src', /jade-wQ/);
});

test('the board in the lobby is seen like the one in a game', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const board = page.locator('.showcase-board');
  await expect(board).toBeVisible();
  const flat = await box(board);
  expect(Math.abs(flat.width - flat.height)).toBeLessThan(2);

  await seeTilted(page, 'jade');
  await page.reload();
  await expect(board.locator('image[href*="jade-"]').first()).toBeVisible();
  const { width, height } = await box(board);
  expect(height / width).toBeLessThan(0.9);
  const caption = await box(page.locator('.showcase figcaption'));
  expect(caption.y + caption.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  // Nearer pieces stand in front of those behind them.
  const [near, far] = await board.evaluate(element => {
    const pieces = [...element.querySelectorAll<HTMLElement>('.showcase-piece:not([data-captured])')]
      .sort((one, other) => other.getBoundingClientRect().y - one.getBoundingClientRect().y);
    return [pieces[0], pieces[pieces.length - 1]].map(piece => Number(getComputedStyle(piece).zIndex));
  });
  expect(near).toBeGreaterThan(far);
});

test('pieces move by click and by dragging, and a reply slides onto its square', async ({ page }) => {
  await startTiltedGame(page, 'Na6');
  // Without the transition the knight is at the end of its slide at once, until the board places it anew.
  await page.addStyleTag({ content: '[data-piece] { transition: none !important; }' });
  await page.evaluate(() => {
    const watch = () => {
      const knight = document.querySelector<HTMLElement>('[data-board-cell="b8"] [data-piece]');
      if (knight?.style.transform) {
        const { x, y } = knight.querySelector('image')!.getBoundingClientRect();
        document.body.dataset.slide = JSON.stringify({ x, y });
      } else requestAnimationFrame(watch);
    };
    watch();
  });
  await move(page, 'e2', 'e4');
  await expectPiece(page, 'e4');
  await expectPiece(page, 'a6');
  const slide = JSON.parse((await page.locator('body').getAttribute('data-slide'))!) as { x: number; y: number };
  const placed = await box(page.locator('[data-board-cell="a6"] image'));
  expect(Math.abs(slide.x - placed.x)).toBeLessThan(1.5);
  // It keeps the height of the far row until it is placed, which moves its top a little.
  expect(Math.abs(slide.y - placed.y)).toBeLessThan(6);

  const [from, to] = await Promise.all(['g1', 'h3'].map(square => box(page.locator(`[data-square="${square}"]`))));
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await expect(page.locator('[data-square="h3"]')).toHaveAttribute('style', /box-shadow/);
  await page.mouse.up();
  await expectPiece(page, 'h3');
  await expectPiece(page, 'g1', false);
});

test('a click on a square counts for it although a taller piece stands in front', async ({ page }) => {
  await startTiltedGame(page, 'Nf6');
  // The head of the king on e1 covers the lower part of e2.
  const square = await box(page.locator('[data-square="e2"]'));
  await page.mouse.click(square.x + square.width / 2, square.y + square.height * 0.85);
  await expect(page.locator('[data-board-cell="e2"]')).toHaveAttribute('style', /--board-selected-bg/);
});

test('marks land on the square under the pointer, also on a flipped board', async ({ page }) => {
  await startTiltedGame(page, 'Nf6');
  const circle = async (square: string) => {
    const { x, y, width, height } = await box(page.locator(`[data-square="${square}"]`));
    await page.mouse.click(x + width / 2, y + height / 2, { button: 'right' });
    await expect(page.locator(`[data-board-cell="${square}"] .board-circle`)).toBeVisible();
  };
  await circle('a8');
  await circle('h5');
  await page.getByLabel('Board tools').click();
  await page.getByRole('button', { name: 'Flip board' }).click();
  await circle('a1');
  await expect(page.locator('.board-circle')).toHaveCount(3);
});

test.describe('on a phone', () => {
  test.use(phone);

  test('the tilted board stays within the screen and clear of the players', async ({ page }) => {
    await startTiltedGame(page, 'Nf6');
    const [king, corner, opponent, you] = await Promise.all([
      box(page.locator('[data-board-cell="e8"] image')), box(page.locator('[data-square="a1"]')),
      box(page.locator('.board-player.bottom-full')), box(page.locator('.board-player.top-full')),
    ]);
    expect(king.y).toBeGreaterThanOrEqual(opponent.y + opponent.height - 1);
    expect(corner.y + corner.height).toBeLessThan(you.y);
    expect(corner.x).toBeGreaterThan(0);
    // The screen is tall enough for rows that are easy to hit.
    expect((await box(page.locator('[data-square="a8"]'))).height).toBeGreaterThan(32);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

    await page.locator('[data-board-cell="b1"]').tap();
    await page.locator('[data-board-cell="c3"]').tap();
    await expectPiece(page, 'c3');
    await expectPiece(page, 'f6');
  });
});

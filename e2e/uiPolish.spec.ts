import { expect, test } from '@playwright/test';
import { joinAs, pickTimeControl } from './helpers';

for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }]) {
  test(`the default game can be started without scrolling at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/zh/');
    await page.getByRole('button', { name: '对战电脑' }).click();
    await expect(page.locator('form button[type=submit]')).toBeInViewport({ ratio: 1 });
    const choices = page.locator('label:has(input[name=difficulty])');
    await expect(choices).toHaveText(['简单', '中等', '困难', '专家', '大师', '冠军', '自定义']);
    await choices.nth(4).click();
    await expect(page.getByRole('radio', { name: '特级大师' })).toBeChecked();
    await expect(page.locator('#difficulty-help')).toContainText('特级大师');
  });
}

test('longer difficulty labels still leave room to start in landscape', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await page.goto('/fr/');
  await page.getByRole('button', { name: 'vs Ordinateur' }).click();
  await expect(page.locator('form button[type=submit]')).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('radio', { name: 'Personnalisé' })).toBeInViewport({ ratio: 1 });
});

test('room ID guidance waits for blur or submission unless a character is invalid', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Alice');
  await page.getByRole('button', { name: 'I have a room ID' }).click();
  const id = page.locator('#roomId');
  await id.fill('a');
  await expect(id).toHaveValue('A');
  await expect(id).toHaveAttribute('aria-invalid', 'false');
  await expect(id).toHaveAccessibleDescription(/10–32/);
  await id.blur();
  await expect(page.getByRole('alert')).toContainText('10–32');
  await id.fill('ABC');
  await expect(id).toHaveAttribute('aria-invalid', 'false');
  await id.press('Enter');
  await expect(id).toHaveAttribute('aria-invalid', 'true');
  await id.fill('ab!');
  await expect(id).toHaveAttribute('aria-invalid', 'true');
  await id.fill('ab-c_12345');
  await expect(id).toHaveAttribute('aria-invalid', 'false');
  await expect(page.locator('form button[type=submit]')).toBeEnabled();
});

test('a short phone keeps the board legible and can practice the game being watched', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Famous Games' }).click();
  await page.getByRole('button', { name: /Opera Game/ }).click();
  const board = page.locator('.chess-board-frame');
  await expect(board).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => (await board.boundingBox())?.width).toBeGreaterThanOrEqual(260);
  const title = page.getByRole('button', { name: /Opera Game/ });
  await title.click();
  await expect(page.getByText('Morphy brought every piece into play', { exact: false })).toBeVisible();
  await title.click();
  await page.getByRole('button', { name: 'Guess the moves' }).click();
  await expect(page.getByText('Find Morphy’s move')).toBeVisible();
  await page.getByRole('button', { name: 'Leave Game' }).click();
  await expect(page.getByRole('button', { name: 'Guess the moves' })).toHaveAttribute('aria-pressed', 'true');
});

test('mobile practice separates focus and undo from restart in the menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/zh/');
  await page.getByRole('button', { name: '对战电脑' }).click();
  await page.locator('form button[type=submit]').click();
  await page.getByRole('button', { name: '专注模式' }).click();
  await page.getByRole('button', { name: '退出专注' }).click();
  await expect(page.getByRole('button', { name: '专注模式' })).toBeFocused();
  await page.getByRole('button', { name: /菜单/ }).click();
  await expect(page.getByRole('button', { name: '交换执子' })).toBeVisible();
  await expect(page.getByRole('button', { name: '重新开始' })).toBeVisible();
});

test('the row of the side to move stays clear of the board frame', async ({ page }) => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.getByRole('button', { name: 'vs Computer' }).click();
    await page.locator('form button[type=submit]').click();
    const active = page.locator('.board-player[data-active]');
    await expect(active).toContainText('Your turn');
    const gap = async () => {
      const [row, frame] = await Promise.all([active.boundingBox(), page.locator('.chess-board-frame').boundingBox()]);
      return row!.y - (frame!.y + frame!.height);
    };
    // The frame draws a 2px ring outside its own box.
    await expect.poll(gap).toBeGreaterThan(3);
  }
});

test('selecting a piece lights up only what it can take', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('single-player-saved-game', JSON.stringify({
    version: 2, difficulty: 'easy', playerColor: 'w', savedAt: Date.now(), moves: ['e4', 'd5'],
  })));
  await page.reload();
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.getByRole('button', { name: /Continue saved game/ }).click();
  const piece = (square: string) => page.locator(`[data-board-cell="${square}"] [data-piece]`);
  await expect(piece('d5')).toHaveCSS('filter', 'none');
  await page.locator('[data-board-cell="e4"]').click();
  await expect(piece('d5')).toHaveCSS('filter', /drop-shadow/);
  await expect(piece('e4')).toHaveCSS('filter', 'none');
  await expect(piece('e7')).toHaveCSS('filter', 'none');
  await page.locator('[data-board-cell="g1"]').click();
  await expect(piece('d5')).toHaveCSS('filter', 'none');
});

test.describe('on a phone held sideways', () => {
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
  test('the player rows leave room for a clock', async ({ page }) => {
    await page.goto('/');
    await pickTimeControl(page, '5+3');
    await joinAs(page, 'Alice');
    for (const color of ['w', 'b']) {
      const row = page.locator(`.board-player[data-player="${color}"]`);
      const clock = row.getByRole('timer');
      await expect(clock).toBeVisible();
      await expect(row).toBeInViewport({ ratio: 1 });
      // The row hides whatever does not fit.
      const [outer, inner] = [(await row.boundingBox())!, (await clock.boundingBox())!];
      expect(inner.y).toBeGreaterThanOrEqual(outer.y);
      expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
    }
  });
});

for (const pieces of ['classic', 'modern']) {
  test(`black pieces to choose from stand out in the dark theme (${pieces})`, async ({ page, context }) => {
    await page.addInitScript((saved) => {
      localStorage.setItem('app-theme', 'dark');
      localStorage.setItem('chess.boardAppearance', saved);
    }, JSON.stringify({ pieces }));
    await page.goto('/');
    await page.getByRole('button', { name: 'vs Computer' }).click();
    await page.getByRole('button', { name: 'Set up a position' }).click();
    // A pawn is one plain shape, without the light lines of the other pieces.
    const picture = await page.getByRole('button', { name: 'Black pawn', exact: true }).screenshot();
    const contrast = await (await context.newPage()).evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      canvas.drawImage(image, 0, 0);
      const { data } = canvas.getImageData(0, 0, image.width, image.height);
      const luminances = Array.from({ length: data.length / 4 }, (_, pixel) =>
        [0.2126, 0.7152, 0.0722].reduce((sum, weight, channel) => {
          const value = data[pixel * 4 + channel] / 255;
          return sum + weight * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
        }, 0));
      const lightest = luminances.reduce((one, other) => Math.max(one, other));
      const darkest = luminances.reduce((one, other) => Math.min(one, other));
      return (lightest + 0.05) / (darkest + 0.05);
    }, picture.toString('base64'));
    // What WCAG asks of graphics.
    expect(contrast).toBeGreaterThan(3);
  });
}

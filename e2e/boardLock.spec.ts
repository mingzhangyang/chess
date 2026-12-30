import { devices, expect, test, type Page } from '@playwright/test';
import { expectPiece, joinAs, move } from './helpers';

// Requests that a service worker answers never reach page.route.
test.use({ serviceWorkers: 'block' });

const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
const ENGINE = '**/chessAiWorker*';

/** An engine that always answers with the same move after a while. */
const scriptedEngine = (reply: string, delayMs: number) => `
  self.onmessage = ({ data }) => {
    if (data.type !== 'compute-best-move') return;
    setTimeout(() => self.postMessage({
      type: 'best-move-result', requestId: data.requestId, fen: data.fen, bestMove: '${reply}',
    }), ${delayMs});
  };`;

async function useEngine(page: Page, reply: string, delayMs = 100) {
  await page.unroute(ENGINE);
  await page.route(ENGINE, (route) => route.fulfill({
    contentType: 'text/javascript',
    headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' },
    body: scriptedEngine(reply, delayMs),
  }));
}

const breakEngine = (page: Page) => page.route(ENGINE, (route) => route.fulfill({ status: 404, body: 'gone' }));

async function startComputerGame(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Vs Computer' }).click();
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('[data-board-cell="e2"]')).toBeVisible();
}

const tapMove = async (page: Page, from: string, to: string) => {
  await page.locator(`[data-board-cell="${from}"]`).tap();
  await page.locator(`[data-board-cell="${to}"]`).tap();
};

/** Slip off a piece so quickly that the release arrives before the drag has been rendered. */
const flick = (page: Page, square: string) => page.evaluate((name) => {
  const piece = document.querySelector(`[data-board-cell="${name}"] [data-piece]`)!;
  const { x, y } = piece.getBoundingClientRect();
  const send = (type: string, dx: number) => piece.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, isPrimary: true, pointerId: 7, pointerType: 'touch', clientX: x + 10 + dx, clientY: y + 10,
  }));
  send('pointerdown', 0);
  send('pointermove', 20);
  send('pointerup', 20);
}, square);

test.describe('on a phone', () => {
  test.use(phone);

  test('a slipped tap does not leave the board dead', async ({ page }) => {
    await useEngine(page, 'e5');
    await startComputerGame(page);
    await flick(page, 'g1');
    await tapMove(page, 'e2', 'e4');
    await expectPiece(page, 'e4');
    await expectPiece(page, 'e5');

    // The same slip while the computer is thinking.
    await useEngine(page, 'd5', 1_000);
    await tapMove(page, 'd2', 'd4');
    await flick(page, 'g1');
    await expect(page.locator('[data-piece][style*="opacity: 0.32"]')).toHaveCount(0);
  });

  test('a missing engine leaves the first move to the player and offers a retry', async ({ page }) => {
    await breakEngine(page);
    await startComputerGame(page);
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Computer is unavailable');
    await expect(alert.getByRole('button', { name: 'Retry' })).toBeInViewport();

    await tapMove(page, 'e2', 'e4');
    await expectPiece(page, 'e4');
    await expect(alert).toBeVisible();

    // Full screen hides everything around the board, but not the way out.
    await page.getByLabel('Board tools').click();
    await page.getByRole('button', { name: 'Full screen' }).click();
    await useEngine(page, 'e5');
    await alert.getByRole('button', { name: 'Retry' }).tap();
    await expectPiece(page, 'e5');
    await expect(alert).toHaveCount(0);
  });

  test('a tap on the board leaves the review and the game goes on', async ({ page }) => {
    await useEngine(page, 'e5');
    await startComputerGame(page);
    await tapMove(page, 'e2', 'e4');
    await expectPiece(page, 'e5');
    await page.locator('[data-ply="1"]').last().tap();
    await expect(page.getByText('Review · 1/2').last()).toBeVisible();

    await page.locator('[data-board-cell="a4"]').tap();
    await expect(page.getByText('Review · 1/2')).toHaveCount(0);
    await expectPiece(page, 'e5');
    await tapMove(page, 'd2', 'd4');
    await expectPiece(page, 'd4');
  });
});

test('a move tried with the mouse during the review returns to the live game', async ({ page }) => {
  await useEngine(page, 'e5');
  await startComputerGame(page);
  await move(page, 'e2', 'e4');
  await expectPiece(page, 'e5');
  await page.locator('[data-ply="1"]').first().click();
  const label = page.locator('.board-review-strip strong');
  await expect(label).toHaveText('Review · 1/2');

  // Nothing is played from the reviewed position.
  await page.locator('[data-board-cell="d2"]').dragTo(page.locator('[data-board-cell="d4"]'));
  await expect(label).toHaveCount(0);
  await expectPiece(page, 'd4', false);
  await move(page, 'd2', 'd4');
  await expectPiece(page, 'd4');

  // The keyboard leaves the review the same way.
  await page.locator('[data-ply="1"]').first().click();
  await expect(label).toBeVisible();
  await page.locator('[data-board-cell="a4"]').press('Enter');
  await expect(label).toHaveCount(0);
});

test('replaying the last move ends in the live game although the computer answers meanwhile', async ({ page }) => {
  await useEngine(page, 'e5', 600);
  await startComputerGame(page);
  await move(page, 'e2', 'e4');
  await page.waitForTimeout(250);
  await page.getByRole('button', { name: 'Replay last move' }).first().click();
  await expect(page.locator('.board-review-strip strong')).toBeVisible();
  await expect(page.locator('[data-ply="2"]').first()).toBeVisible();
  await expect(page.locator('.board-review-strip strong')).toHaveCount(0, { timeout: 2_000 });
  await move(page, 'd2', 'd4');
  await expectPiece(page, 'd4');
});

test('a player who moves gets an engine again without pressing retry', async ({ page }) => {
  await breakEngine(page);
  await startComputerGame(page);
  await expect(page.getByRole('alert')).toBeVisible();
  await useEngine(page, 'e5');
  await move(page, 'e2', 'e4');
  await expectPiece(page, 'e5');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a click on the board leaves the review in an online room', async ({ page }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  await move(page, 'e2', 'e4');
  await expectPiece(page, 'e4');
  await page.getByRole('button', { name: 'Previous move' }).first().click();
  const label = page.locator('.board-review-strip strong');
  await expect(label).toHaveText('Review · 0/1');
  await page.locator('[data-board-cell="a4"]').click();
  await expect(label).toHaveCount(0);
  await expectPiece(page, 'e4');
});

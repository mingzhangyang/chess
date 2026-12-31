import { expect, test, type Page } from '@playwright/test';
import { RATED_OPPONENTS } from '../src/utils/ratedOpponents';
import { RATING_TEST_KEY, playRatedGame, startRatingTest, type RatingTest } from '../src/utils/ratingTest';
import { expectPiece, move } from './helpers';

// Requests that a service worker answers never reach page.route.
test.use({ serviceWorkers: 'block' });

const firstOpponent = playRatedGame(startRatingTest('casual')).current!.opponent;

async function openTest(page: Page) {
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.getByRole('button', { name: 'Level test' }).click();
}

/** Opens the app with a test already under way. */
async function openWith(page: Page, state: Partial<RatingTest>) {
  await page.goto('/');
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
    RATING_TEST_KEY, JSON.stringify({ ...startRatingTest('casual'), ...state }),
  ] as const);
  await page.reload();
  await openTest(page);
}

const stored = (page: Page): Promise<RatingTest> =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), RATING_TEST_KEY);
const occupied = (page: Page): Promise<Array<string | null>> => page.locator('[data-board-cell]:has(svg)')
  .evaluateAll((cells) => cells.map((cell) => cell.getAttribute('data-board-cell')).sort());
const opponentShown = (page: Page, rating: number) => page.getByText(`(${rating})`).first();

test('a game of the level test can be left and continued, but not taken back', async ({ page }) => {
  await page.goto('/');
  await openTest(page);
  await page.getByRole('radio', { name: 'Casual player' }).check();
  await page.getByRole('button', { name: 'Start the test' }).click();
  await expect(opponentShown(page, firstOpponent)).toBeVisible();
  for (const name of ['Undo Move', 'Reset Game', 'Swap Colors']) await expect(page.getByRole('button', { name })).toHaveCount(0);

  await move(page, 'e2', 'e4');
  await expectPiece(page, 'e4');
  // The reply, from whichever engine this opponent uses.
  await expect.poll(async () => (await stored(page)).current?.moves.length, { timeout: 15_000 }).toBe(2);

  await page.getByRole('button', { name: 'Leave Game' }).click();
  await expect(page.getByText('Games finished: 0 of 6')).toBeVisible();
  await page.reload();
  await openTest(page);
  await page.getByRole('button', { name: 'Continue the game' }).click();
  await expectPiece(page, 'e4');
  await expect(opponentShown(page, firstOpponent)).toBeVisible();
});

test('resigning counts as one loss and brings a weaker opponent with the other color', async ({ page }) => {
  await openWith(page, {});
  await page.getByRole('button', { name: 'Next game' }).click();
  // The opponent is thinking when the player resigns, and must not move afterwards.
  await move(page, 'e2', 'e4');
  await expect(page.getByText(/is thinking/).first()).toBeAttached();
  await page.getByRole('button', { name: 'Resign' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Resign' }).click();
  await expect(page.getByRole('dialog')).toContainText('You lost');
  await expect(page.getByRole('dialog')).toContainText('Games finished: 1 of 6');
  await page.getByRole('dialog').getByRole('button', { name: 'Later' }).click();
  // The result stays on the board, and the dialog can be opened again from it.
  const banner = page.locator('.board-result');
  await expect(banner).toContainText('You lost · Resignation');
  await banner.getByRole('button', { name: 'View result' }).click();
  await expect(page.getByRole('dialog')).toContainText('You lost');
  await page.getByRole('dialog').getByRole('button', { name: 'Later' }).click();
  const position = await occupied(page);
  await page.waitForTimeout(2_000);
  expect(await occupied(page)).toEqual(position);
  expect((await stored(page)).results).toEqual([{ opponent: firstOpponent, score: 0 }]);

  await page.getByRole('button', { name: 'Next game' }).click();
  await expect(page.getByText('Playing as Black')).toBeVisible();
  const next = await stored(page);
  expect(next.current!.opponent).toBeLessThan(firstOpponent);
  // White's first move comes by itself.
  await expect.poll(async () => (await stored(page)).current?.moves.length, { timeout: 15_000 }).toBe(1);
});

test('a win on the board is recorded, and the sixth game shows the range', async ({ page }) => {
  const opponent = RATED_OPPONENTS[4].rating;
  await openWith(page, {
    results: ([1, 0, 1, 0, 0] as const).map((score) => ({ opponent, score })),
    current: { opponent, playerColor: 'b', moves: ['f3', 'e5', 'g4'] },
  });
  await expect(page.getByText('Games finished: 5 of 6')).toBeVisible();
  await page.getByRole('button', { name: 'Continue the game' }).click();
  await expectPiece(page, 'g4');
  await move(page, 'd8', 'h4');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('You won');
  await expect(dialog).toContainText(/Your level: \d+–\d+ \(80% likely after 6 games\)/);
  const { results, current } = await stored(page);
  expect(results.length).toBe(6);
  expect(results.at(-1)).toEqual({ opponent, score: 1 });
  expect(current).toBeNull();

  await dialog.getByRole('button', { name: 'Later' }).click();
  await page.getByRole('button', { name: 'Leave Game' }).click();
  await expect(page.getByText('80% likely after 6 games')).toBeVisible();
  await expect(page.getByText('not an official FIDE rating')).toBeVisible();

  await page.getByRole('button', { name: 'Start over' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByRole('button', { name: 'Start the test' })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), RATING_TEST_KEY)).toBeNull();
});

test('without the engine a rated game waits instead of playing another one', async ({ page }) => {
  await page.route(/stockfish.*\.wasm/, (route) => route.abort());
  // This opponent plays nothing but Stockfish.
  const opponent = RATED_OPPONENTS.at(-1)!.rating;
  await openWith(page, { current: { opponent, playerColor: 'w', moves: [] } });
  await page.getByRole('button', { name: 'Continue the game' }).click();
  await move(page, 'e2', 'e4');
  // A failed download is noticed at once, not after the time allowed for a slow one.
  await expect(page.getByText('Computer is unavailable. Retry when ready.').first()).toBeVisible({ timeout: 5_000 });
  expect((await stored(page)).current!.moves).toEqual(['e4']);
  await page.unroute(/stockfish.*\.wasm/);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(async () => (await stored(page)).current?.moves.length, { timeout: 20_000 }).toBe(2);
});

test('an ordinary saved game and the level test do not touch each other', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.getByRole('button', { name: 'Start Game' }).click();
  await move(page, 'd2', 'd4');
  await expect(page.getByText('Saved on this device')).toBeVisible();
  const before = await page.evaluate(() => localStorage.getItem('single-player-saved-game'));
  expect(before).not.toBeNull();
  await page.getByRole('button', { name: 'Leave Game' }).click();

  await page.getByRole('button', { name: 'Level test' }).click();
  await page.getByRole('button', { name: 'Start the test' }).click();
  await move(page, 'e2', 'e4');
  await page.getByRole('button', { name: 'Leave Game' }).click();
  await page.getByRole('button', { name: 'Play a game' }).click();
  await expect(page.getByRole('button', { name: 'Continue saved game' })).toBeVisible();
  const after = await page.evaluate(() => localStorage.getItem('single-player-saved-game'));
  expect(JSON.parse(after!).difficulty).toBe('easy');
});

test('a game that ends while the player is about to resign keeps its real result', async ({ page }) => {
  // An opponent that mates a moment after the player's move.
  await page.route('**/chessAiWorker*', (route) => route.fulfill({
    contentType: 'text/javascript',
    headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' },
    body: `self.onmessage = ({ data }) => setTimeout(() => self.postMessage({
      type: 'best-move-result', requestId: data.requestId, fen: data.fen, bestMove: 'Qh4#',
    }), 2000);`,
  }));
  await openWith(page, { current: { opponent: firstOpponent, playerColor: 'w', moves: ['f3', 'e5'] } });
  await page.getByRole('button', { name: 'Continue the game' }).click();
  await move(page, 'g2', 'g4');
  await page.getByRole('button', { name: 'Resign' }).click();
  const confirm = page.getByRole('dialog', { name: 'Resign' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole('dialog')).toContainText('Checkmate');
  expect((await stored(page)).results).toEqual([{ opponent: firstOpponent, score: 0 }]);
});

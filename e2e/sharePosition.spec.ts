import { expect, test } from '@playwright/test';
import { expectPiece } from './helpers';

const ROOK_ENDING = '4k3/7R/1r6/5K2/4P3/8/8/8_b_-_-_0_1';

test('a shared position opens, and the computer can be played from it', async ({ page }) => {
  await page.goto(`/?fen=${ROOK_ENDING}`);
  await expect(page.getByText('A position shared as a link')).toBeVisible();
  await expect(page.getByText('Black to move')).toBeVisible();
  await expectPiece(page, 'h7');
  await expectPiece(page, 'e2', false);

  await page.getByRole('button', { name: 'Play the computer from here' }).click();
  await expect(page.locator('#famous-position')).toHaveValue('custom');
  await expect(page).not.toHaveURL(/fen=/);
  await page.locator('form button[type=submit]').click();
  await expectPiece(page, 'h7');
  await expectPiece(page, 'e2', false);
});

test('a position is set up by tapping and dragging, and the address follows the board', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.getByRole('button', { name: 'Set up a position' }).click();
  await expect(page.getByRole('heading', { name: 'Set up a position' })).toBeVisible();

  await page.getByRole('button', { name: 'Clear board' }).click();
  await expect(page.getByText('White needs exactly one king.')).toBeVisible();
  await page.getByRole('button', { name: 'White king', exact: true }).click();
  await page.locator('[data-board-cell="e1"]').click();
  await page.getByRole('button', { name: 'Black king', exact: true }).click();
  await page.locator('[data-board-cell="e8"]').click();
  await page.getByRole('button', { name: 'White queen', exact: true }).click();
  await page.locator('[data-board-cell="d1"]').click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page).toHaveURL(/[?]fen=4k3\/8\/8\/8\/8\/8\/8\/3QK3_w_-_-_0_1$/);

  // Tapping the same piece again takes it away.
  await page.locator('[data-board-cell="d1"]').click();
  await expectPiece(page, 'd1', false);

  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: 'Share link' })).toBeEnabled();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('button', { name: 'Set up a position' })).toBeVisible();
});

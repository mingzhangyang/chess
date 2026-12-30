import { expect, test, type Page } from '@playwright/test';
import { expectPiece, move } from './helpers';

async function openPractice(page: Page) {
  await page.getByRole('button', { name: 'vs Computer' }).click();
  await page.getByRole('button', { name: 'Famous game practice' }).click();
}

test('a famous game is only watched from the famous games tab', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Famous Games' }).click();
  await expect(page.getByRole('button', { name: /Opera Game/ })).toContainText('17 moves');
  await page.getByRole('button', { name: /Opera Game/ }).click();
  // It opens at the first move, with nothing to find.
  await expect(page.getByText('Review · 0/33')).toBeVisible();
  await expect(page.getByText('Find Morphy’s move')).toHaveCount(0);
  await expectPiece(page, 'e2');

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByText('Review · 2/33')).toBeVisible();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  await page.getByRole('button', { name: 'Key position' }).click();
  await expect(page.getByText('Review · 30/33')).toBeVisible();
  // The board takes no moves.
  await move(page, 'b3', 'b8');
  await expectPiece(page, 'b8', false);
  await expectPiece(page, 'b3');

  await page.getByRole('button', { name: 'Back to the start' }).click();
  await expect(page.getByText('Review · 0/33')).toBeVisible();
  await page.getByRole('button', { name: 'Leave Game' }).click();
  await expect(page.getByRole('button', { name: /Opera Game/ })).toContainText('17 moves');
});

test('a famous game can be guessed, watched to the end and is marked as finished', async ({ page }) => {
  await page.goto('/');
  await openPractice(page);
  await page.getByRole('button', { name: /Opera Game/ }).click();
  await expect(page.getByText('Find Morphy’s move')).toBeVisible();
  await expect(page.getByText('Move 1 of 2')).toBeVisible();

  // A legal move that was not played stays off the board.
  await move(page, 'b3', 'b7');
  await expect(page.getByText('Not Qb7.')).toBeVisible();
  await expectPiece(page, 'b7', false);

  await move(page, 'b3', 'b8');
  await expectPiece(page, 'b8');
  // The recorded reply comes by itself, and the hint marks the rook.
  await expect(page.getByText('Move 2 of 2')).toBeVisible();
  await page.getByRole('button', { name: 'Hint' }).click();
  await expect(page.getByText('Move the marked piece.')).toBeVisible();
  await page.getByRole('button', { name: 'Show move' }).click();
  await expect(page.getByText('Complete: 0 of 2 found at the first try')).toBeVisible();
  await expect(page.getByText('Morphy brought every piece into play')).toBeVisible();

  await page.getByRole('button', { name: 'Replay from the start' }).click();
  await expectPiece(page, 'e2');
  await expectPiece(page, 'e4');
  await expect(page.getByText('Review · 3/33')).toBeVisible();

  await page.getByRole('button', { name: 'Leave Game' }).click();
  await expect(page.getByRole('button', { name: /Opera Game/ })).toContainText('Finished · 0 of 2 at the first try');
  await page.reload();
  await openPractice(page);
  await expect(page.getByRole('button', { name: /Opera Game/ })).toContainText('Finished');
});

test('the rest of a long game plays on from the last guess', async ({ page }) => {
  await page.goto('/');
  await openPractice(page);
  await page.getByRole('button', { name: /Game of the Century/ }).click();
  for (let count = 1; count <= 9; count += 1) {
    await expect(page.getByText(`Move ${count} of 9`)).toBeVisible();
    await page.getByRole('button', { name: 'Hint' }).click();
    await page.getByRole('button', { name: 'Show move' }).click();
  }
  const moves = page.getByRole('log', { name: 'Move history' }).getByRole('button');
  await expect(moves).toHaveCount(50);
  await page.getByRole('button', { name: 'Watch the rest' }).click();
  await expect(moves).toHaveCount(82);
  await expect(page.getByText(/Review · 5[1-3]\/82/)).toBeVisible();
  await page.getByRole('button', { name: 'Next game' }).click();
  await expect(page.getByText('Find Timman’s move')).toBeVisible();
});

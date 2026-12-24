import { devices, expect, test } from '@playwright/test';
import { expectPiece, joinAs, move } from './helpers';

test('two players meet through an invite link and play a timed game', async ({ page: alice, browser }) => {
  await alice.goto('/');
  await alice.getByLabel('Time control').selectOption('5+3');
  await joinAs(alice, 'Alice');
  await expect(alice).toHaveURL(/\?room=[A-Z0-9]{10}$/);

  // Bob is on a phone and opens the link.
  const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
  const context = await browser.newContext({ ...phone, locale: 'en-US' });
  const bob = await context.newPage();
  await bob.goto(alice.url());
  await expect(bob.getByText('You have been invited to room')).toBeVisible();
  await joinAs(bob, 'Bob');

  await move(alice, 'e2', 'e4');
  await expectPiece(bob, 'e4');
  await move(bob, 'e7', 'e5');
  await expectPiece(alice, 'e5');
  await expect(alice.getByRole('timer', { name: 'White clock' })).toHaveText(/^4:5/);

  // A reload brings Alice back as White.
  await alice.reload();
  await expectPiece(alice, 'e4');
  await move(alice, 'g1', 'f3');
  await expectPiece(bob, 'f3');

  await alice.getByRole('button', { name: 'Offer draw' }).click();
  await expect(bob.getByRole('dialog')).toContainText('Alice offers a draw');
  await bob.getByRole('button', { name: 'Decline' }).click();
  await expect(alice.getByText('Draw offer declined or expired.')).toBeVisible();

  await bob.getByRole('button', { name: 'Menu' }).first().click();
  await bob.getByRole('button', { name: 'Resign' }).click();
  await bob.getByRole('dialog').getByRole('button', { name: 'Resign' }).click();
  await expect(alice.getByRole('dialog')).toContainText('Resignation');
  await expect(alice.getByRole('dialog')).toContainText('You won');
  await expect(bob.getByRole('dialog')).toContainText('You lost');
  await context.close();
});

test('a dropped player gets the seat back although someone is watching', async ({ page: alice, browser }) => {
  await alice.goto('/');
  await joinAs(alice, 'Alice');
  const link = alice.url();
  const others = await Promise.all(['Bob', 'Carol'].map(() => browser.newContext({ locale: 'en-US' })));
  const [bob, carol] = await Promise.all(others.map((context) => context.newPage()));
  await bob.goto(link);
  await joinAs(bob, 'Bob');
  await carol.goto(link);
  await joinAs(carol, 'Carol');

  await move(alice, 'd2', 'd4');
  await expectPiece(bob, 'd4');
  await others[0].setOffline(true);
  await bob.reload().catch(() => undefined);
  await others[0].setOffline(false);
  await bob.goto(link);
  await expectPiece(bob, 'd4');
  await move(bob, 'd7', 'd5');
  await expectPiece(alice, 'd5');
  await expectPiece(carol, 'd5');
  await Promise.all(others.map((context) => context.close()));
});

test('players who turn on their cameras see each other', async ({ page: alice, browser }) => {
  await alice.goto('/');
  await joinAs(alice, 'Alice');
  const context = await browser.newContext({ locale: 'en-US' });
  const bob = await context.newPage();
  await bob.goto(alice.url());
  await joinAs(bob, 'Bob');

  for (const page of [alice, bob]) {
    await page.getByRole('button', { name: 'Enable camera and microphone' }).click();
  }
  for (const page of [alice, bob]) {
    // Two live pictures: one's own and the opponent's.
    await expect.poll(() => page.locator('video').evaluateAll((videos) =>
      (videos as HTMLVideoElement[]).filter((video) => video.videoWidth > 0 && video.currentTime > 0).length,
    ), { timeout: 15_000 }).toBe(2);
  }
  await context.close();
});

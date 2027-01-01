import { devices, expect, test, type Browser, type Page } from '@playwright/test';
import { expectPiece, joinAs, move, pickTimeControl } from './helpers';

test('two players meet through an invite link and play a timed game', async ({ page: alice, browser }) => {
  await alice.goto('/');
  await pickTimeControl(alice, '5+3');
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

test('the buttons for the room ID and the invite link say themselves that it was copied', async ({ page }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

  await page.getByRole('button', { name: 'Copy Room ID' }).click();
  await expect(page.getByRole('button', { name: 'Room ID copied' })).toBeVisible();
  expect(page.url()).toContain(`?room=${await clipboard()}`);

  await page.getByRole('button', { name: 'Invite a friend' }).click();
  const copied = page.getByRole('button', { name: 'Invite link copied' });
  await expect(copied).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Invite link copied' })).toHaveCount(1);
  expect(await clipboard()).toBe(page.url());
  await expect(page.getByRole('button', { name: 'Invite a friend' })).toBeVisible();
  await expect(copied).toHaveCount(0);

  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('refused')); });
  await page.getByRole('button', { name: 'Invite a friend' }).click();
  await expect(page.getByRole('button', { name: 'Could not copy the invite link' })).toBeVisible();
});

test('on a phone the invite says that the link was copied, but not after sharing it', async ({ browser }) => {
  const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
  const context = await browser.newContext({ ...phone, locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  await page.goto('/');
  await joinAs(page, 'Alice');
  const invite = page.getByRole('button', { name: 'Invite a friend' });

  await page.evaluate(() => { Object.assign(navigator, { share: async (data: ShareData) => { document.title = `shared ${data.url}`; } }); });
  await invite.click();
  await expect(page).toHaveTitle(`shared ${page.url()}`);
  await expect(invite).toBeVisible();

  // Not every browser on a phone can share.
  await page.evaluate(() => { Object.assign(navigator, { share: undefined }); });
  await invite.click();
  await expect(page.getByRole('button', { name: 'Invite link copied' })).toHaveText('Copied');
  await expect(invite).toBeVisible();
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

/**
 * Two players, of whom Alice can lose her connection without noticing, as on a bad Wi-Fi.
 * From then on it carries nothing to her, and with `'both'` nothing from her either.
 */
async function startWithFragileConnection(alice: Page, browser: Browser) {
  let lost: 'both' | 'answers' | null = null;
  let connections = 0;
  await alice.routeWebSocket(/\/ws\//, (socket) => {
    connections += 1;
    const isFirst = connections === 1;
    const room = socket.connectToServer();
    socket.onMessage((message) => { if (!isFirst || lost !== 'both') room.send(message); });
    room.onMessage((message) => { if (!isFirst || !lost) socket.send(message); });
  });
  await alice.goto('/');
  await joinAs(alice, 'Alice');
  const context = await browser.newContext({ locale: 'en-US' });
  const bob = await context.newPage();
  await bob.goto(alice.url());
  await joinAs(bob, 'Bob');
  await expect(alice.locator('.board-stage')).toHaveAttribute('data-turn', 'you');
  return { bob, lose: (what: 'both' | 'answers') => { lost = what; }, connections: () => connections };
}

for (const what of ['both', 'answers'] as const) {
  test(`a move played on a dead connection still counts (lost: ${what})`, async ({ page: alice, browser }) => {
    const { bob, lose, connections } = await startWithFragileConnection(alice, browser);
    lose(what);
    await move(alice, 'e2', 'e4');
    await expect.poll(connections, { timeout: 8_000 }).toBe(2);
    await expectPiece(bob, 'e4');
    await expect(bob.locator('.board-stage')).toHaveAttribute('data-turn', 'you');
    // It was played once, and the game goes on.
    await move(bob, 'e7', 'e5');
    await expectPiece(alice, 'e5');
    await expectPiece(alice, 'e4');
    await move(alice, 'g1', 'f3');
    await expectPiece(bob, 'f3');
    await expect(bob.locator('[data-move-row]')).toHaveCount(2);
    await bob.context().close();
  });
}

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

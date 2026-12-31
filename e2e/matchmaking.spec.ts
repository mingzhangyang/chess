import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectPiece, joinAs, move, pickTimeControl } from './helpers';

async function openPlayer(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ locale: 'en-US' });
  return context.newPage();
}

async function lookForOpponent(page: Page, name: string, timeControl: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Your name').fill(name);
  await pickTimeControl(page, timeControl);
  await page.getByRole('button', { name: 'Find an opponent' }).click();
}

const board = (page: Page) => page.locator('[data-board-cell="e2"]');

/** The matched pair as [white, black]. */
async function byColor(one: Page, other: Page): Promise<[Page, Page]> {
  await expect(one.getByText(/Playing as (White|Black)/)).toBeVisible();
  return (await one.getByText('Playing as White').count()) ? [one, other] : [other, one];
}

// Each test uses its own time control, because they run at the same time against one server.
test('two strangers are matched, play, and look for someone new', async ({ page: alice, browser }) => {
  const bob = await openPlayer(browser);
  await lookForOpponent(alice, 'Alice', '5+3');
  await expect(alice.getByText('Looking for an opponent…')).toBeVisible();
  await expect(alice).toHaveTitle(/^Looking for an opponent…/);
  const chime = alice.waitForRequest('**/match-found.wav');
  await lookForOpponent(bob, 'Bob', '5+3');
  await chime;

  await expect(board(alice)).toBeVisible();
  await expect(board(bob)).toBeVisible();
  expect(new URL(alice.url()).searchParams.get('room')).toBe(new URL(bob.url()).searchParams.get('room'));
  // The camera is off until both turn it on, and a stranger's room has no invite link.
  await expect(alice.getByText('Camera and microphone are off')).toBeVisible();
  await expect(alice.getByRole('button', { name: 'Invite a friend' })).toHaveCount(0);
  await expect(alice.getByRole('button', { name: 'Copy Room ID' })).toHaveCount(0);
  await expect(alice).toHaveTitle(/^Online game/);

  // The clocks do not run yet, so the board has to say who begins.
  const [white, black] = await byColor(alice, bob);
  const turn = (page: Page, color: 'w' | 'b') => page.locator(`[data-player="${color}"]`);
  await expect(turn(white, 'w')).toContainText('Your turn');
  await expect(turn(black, 'w')).toContainText('To move');
  await expect(white.getByText('You play White. Make the first move.').first()).toBeVisible();
  await expect(black.getByText('You play Black. White moves first.').first()).toBeVisible();
  await move(white, 'e2', 'e4');
  await expectPiece(black, 'e4');
  await move(black, 'e7', 'e5');
  await expectPiece(white, 'e5');
  await expect(white.getByRole('timer', { name: 'White clock' })).toHaveText(/^(5:0|4:5)/);
  await expect(white.getByRole('button', { name: 'Find a new opponent' })).toBeDisabled();

  // A reload returns to the same game, which is still one between strangers.
  await white.reload();
  await expectPiece(white, 'e5');
  await expect(white.getByRole('button', { name: 'Invite a friend' })).toHaveCount(0);

  const resign = async () => {
    await black.getByRole('button', { name: 'Resign' }).click();
    await black.getByRole('dialog').getByRole('button', { name: 'Resign' }).click();
  };
  await resign();
  const askForRematch = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Rematch' }).click();
  await askForRematch(white);
  await expect(white.getByText('Waiting for your opponent to agree to a new game…')).toBeVisible();
  // One dialog at a time, so that the keyboard reaches both answers.
  await expect(black.getByRole('dialog')).toHaveCount(1);
  await expect(black.getByRole('dialog')).toContainText('would like a rematch');
  await expect(black.getByRole('button', { name: 'Decline' })).toBeFocused();
  await black.keyboard.press('Enter');
  await expect(white.getByText('New game declined or expired.')).toBeVisible();
  await expectPiece(white, 'e5');

  // The other player can change their mind.
  await askForRematch(black);
  await expect(white.getByRole('button', { name: 'Decline' })).toBeFocused();
  await white.keyboard.press('Tab');
  await expect(white.getByRole('button', { name: 'Approve' })).toBeFocused();
  await white.keyboard.press('Enter');
  // The result of the old game does not stay open on either side.
  for (const page of [white, black]) {
    await expectPiece(page, 'e2');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }

  await move(white, 'e2', 'e4');
  await expectPiece(black, 'e4');
  await resign();
  const firstRoom = white.url();
  await white.getByRole('dialog').getByRole('button', { name: 'Find a new opponent' }).click();
  await expect(white.getByText('Looking for an opponent…')).toBeVisible();
  await black.getByRole('dialog').getByRole('button', { name: 'Find a new opponent' }).click();
  await expect(board(white)).toBeVisible();
  await expect(board(black)).toBeVisible();
  expect(white.url()).not.toBe(firstRoom);
  await expectPiece(white, 'e2');
  await bob.context().close();
});

test('someone who cancelled or chose another time is not matched', async ({ page: alice, browser }) => {
  const [bob, carol] = [await openPlayer(browser), await openPlayer(browser)];
  await lookForOpponent(alice, 'Alice', '10+5');
  await expect(alice.getByText('Looking for an opponent…')).toBeVisible();
  await alice.getByRole('button', { name: 'Cancel' }).click();
  // The form is as it was.
  await expect(alice.getByLabel('Your name')).toHaveValue('Alice');
  await expect(alice.getByRole('radio', { name: '10 + 5' })).toBeChecked();

  await lookForOpponent(carol, 'Carol', '15+10');
  await lookForOpponent(bob, 'Bob', '10+5');
  await expect(bob.getByText('Looking for an opponent…')).toBeVisible();
  await expect(bob.getByRole('timer')).toHaveText('0:03');
  await expect(board(alice)).toHaveCount(0);
  await expect(board(bob)).toHaveCount(0);
  await expect(board(carol)).toHaveCount(0);
  await Promise.all([bob, carol].map((page) => page.context().close()));
});

test('after half a minute the search offers other ways to play', async ({ page: alice }) => {
  await alice.clock.install();
  await lookForOpponent(alice, 'Alice', '30+0');
  await expect(alice.getByText('Looking for an opponent…')).toBeVisible();
  await expect(alice.getByRole('button', { name: 'Play the computer' })).toHaveCount(0);
  await alice.clock.runFor(31_000);
  await alice.getByRole('button', { name: 'Invite a friend' }).click();
  await expect(board(alice)).toBeVisible();
  await expect(alice.getByRole('timer', { name: 'White clock' })).toHaveText('30:00');
  await expect(alice.getByRole('button', { name: 'Invite a friend' }).first()).toBeVisible();
});

test('an opponent who leaves can be replaced', async ({ page: alice, browser }) => {
  const bob = await openPlayer(browser);
  await lookForOpponent(alice, 'Alice', '3+2');
  await lookForOpponent(bob, 'Bob', '3+2');
  // The board is there before the players are in the room. This text needs both of them.
  await expect(alice.getByText(/You play (White|Black)\./).first()).toBeVisible();
  await bob.context().close();
  await expect(alice.getByText('Opponent disconnected. Waiting for them to return…').first()).toBeVisible();
  await expect(alice.getByRole('button', { name: 'Reset Game' })).toBeDisabled();
  await alice.getByRole('button', { name: 'Find a new opponent' }).click();
  await expect(alice.getByText('Looking for an opponent…')).toBeVisible();
});

test('an opponent who came and went while the page was busy is not awaited as a newcomer', async ({ page: alice, browser }) => {
  // Holds messages back and then delivers them in one go, as after a pause of the page.
  await alice.addInitScript(() => {
    const page = window as unknown as { held: { data: string; deliver: () => void }[] | null };
    page.held = null;
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        this.addEventListener('message', (event) => {
          if (!page.held) return;
          event.stopImmediatePropagation();
          const { data } = event;
          page.held.push({ data, deliver: () => this.dispatchEvent(new MessageEvent('message', { data })) });
        });
      }
    };
  });
  await alice.goto('/');
  await joinAs(alice, 'Alice');
  await expect(alice.getByText('Waiting for an opponent…').first()).toBeVisible();
  await alice.evaluate(() => { (window as any).held = []; });

  const bob = await openPlayer(browser);
  await bob.goto(alice.url());
  await joinAs(bob, 'Bob');
  await expect(bob.getByText(/Playing as (White|Black)/)).toBeVisible();
  await bob.context().close();
  await alice.waitForFunction(() => (window as any).held.some(({ data }: { data: string }) => data.includes('"user-left"')));
  // The room state that follows it.
  await alice.waitForFunction(() => (window as any).held.at(-1).data.includes('"room-state"'));
  await alice.evaluate(() => {
    const { held } = window as any;
    (window as any).held = null;
    held.forEach(({ deliver }: { deliver: () => void }) => deliver());
  });
  await expect(alice.getByText('Opponent disconnected. Waiting for them to return…').first()).toBeVisible();
});

test('a player whose opponent leaves in mid-game can claim the win', async ({ page: alice, browser }) => {
  const bob = await openPlayer(browser);
  await bob.setViewportSize({ width: 390, height: 844 });
  await lookForOpponent(alice, 'Alice', '');
  await lookForOpponent(bob, 'Bob', '');
  await expect(board(alice)).toBeVisible();
  await expect(board(bob)).toBeVisible();
  const [white, black] = await alice.getByText('Playing as White').count() ? [alice, bob] : [bob, alice];
  await move(white, 'e2', 'e4');
  await expectPiece(black, 'e4');
  await move(black, 'e7', 'e5');
  await expectPiece(white, 'e5');

  // A lost connection: Bob, on a phone, has to wait and Alice gets her seat back.
  const { origin } = new URL(alice.url());
  const room = alice.url();
  await alice.goto('about:blank');
  const later = 'Opponent disconnected. If they are not back in 2 minutes, you can claim the win.';
  await expect(bob.getByText(later).last()).toBeVisible();
  await expect(bob.getByRole('button', { name: 'Claim win' })).toHaveCount(0);
  await alice.goto(room);
  await expectPiece(alice, 'e5');
  await expect(bob.getByText(later)).toHaveCount(0);

  // Leaving on purpose takes a second click, because it can cost the game.
  await alice.getByRole('button', { name: 'Leave Room' }).click();
  await alice.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(board(alice)).toBeVisible();
  await alice.getByRole('button', { name: 'Leave Room' }).click();
  await alice.getByRole('dialog').getByRole('button', { name: 'Leave Room' }).click();
  await expect(alice).toHaveURL(`${origin}/`);

  await expect(bob.getByText('Your opponent has left the game.').last()).toBeVisible();
  await bob.getByRole('button', { name: 'Claim win' }).click();
  await expect(bob.getByRole('dialog')).toContainText('You won!');
  await expect(bob.getByRole('dialog')).toContainText('Player left the game');
  await expect(bob.getByRole('dialog').getByRole('button', { name: 'Rematch' })).toHaveCount(0);
  await expect(bob.getByRole('dialog').getByRole('button', { name: 'Find a new opponent' })).toBeVisible();
  await bob.context().close();
});

test('blocking hides the messages, picture and sound of the other player', async ({ page: alice, browser }) => {
  const bob = await openPlayer(browser);
  await alice.goto('/');
  await joinAs(alice, 'Alice');
  await bob.goto(alice.url());
  await joinAs(bob, 'Bob');
  const livePictures = (page: Page) => page.locator('video').evaluateAll((videos) =>
    (videos as HTMLVideoElement[]).filter((video) => video.videoWidth > 0 && video.srcObject).length);
  for (const page of [alice, bob]) {
    await page.getByRole('button', { name: 'Enable camera and microphone' }).click();
  }
  await expect.poll(() => livePictures(alice), { timeout: 15_000 }).toBe(2);

  for (const page of [alice, bob]) {
    if (!(await page.getByLabel('Type a message...').isVisible())) {
      await page.getByRole('button', { name: 'Open chat' }).last().click();
    }
  }
  const say = async (page: Page, text: string) => {
    await page.getByRole('textbox', { name: 'Type a message...' }).fill(text);
    await page.getByRole('button', { name: 'Send message' }).click();
  };
  await say(bob, 'rude words');
  await expect(alice.getByText('rude words')).toBeVisible();

  await alice.getByRole('button', { name: 'Block', exact: true }).click();
  await expect(alice.getByText('rude words')).toHaveCount(0);
  await say(bob, 'more of them');
  await say(alice, 'bye');
  await expect(alice.getByText('bye')).toBeVisible();
  await expect(alice.getByText('more of them')).toHaveCount(0);
  await expect.poll(() => livePictures(alice)).toBe(1);
  // Alice also stopped sending.
  await expect(alice.getByRole('button', { name: 'Turn camera on' }).last()).toBeVisible();
  await expect(alice.getByRole('button', { name: 'Unmute microphone' }).last()).toBeVisible();

  await alice.getByRole('button', { name: 'Unblock' }).click();
  await expect(alice.getByText('more of them')).toBeVisible();
  await expect.poll(() => livePictures(alice)).toBe(2);
  await bob.context().close();
});

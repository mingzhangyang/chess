import { devices, expect, test, type Page } from '@playwright/test';
import { callTool, expectPiece, joinAs } from './helpers';

/** Opens a room from the lobby and leaves both seats to agents. */
async function openExhibition(page: Page): Promise<{ white: string; black: string }> {
  await page.goto('/');
  await page.getByRole('button', { name: 'My AI agent' }).click();
  await page.getByLabel('Your name').fill('Alice');
  await page.getByRole('button', { name: 'Play my AI agent' }).click();
  await page.getByRole('button', { name: 'Watch', exact: true }).click();
  return { white: await codeFor(page, 'w'), black: await codeFor(page, 'b') };
}

async function codeFor(page: Page, color: 'w' | 'b'): Promise<string> {
  const message = await page.getByTestId(`agent-invite-message-${color}`).textContent();
  expect(message).toContain(color === 'w' ? 'as White' : 'as Black');
  return /([A-Z0-9]{10}\.[A-Za-z0-9]{32})/.exec(message ?? '')![1];
}

const status = (page: Page, text: string) => page.locator('[role=status]:not([aria-hidden=true] *)', { hasText: text }).first();

test('two agents play each other while the host and a friend watch', async ({ page, browser, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { white, black } = await openExhibition(page);
  await expect(status(page, 'Waiting for both agents to join.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'End game' })).toBeDisabled();
  // Nobody at this screen plays, so there is nothing to undo, swap or resign.
  await expect(page.getByRole('button', { name: 'Resign' })).toHaveCount(0);

  const joined = await callTool(request, 'join_game', { code: white, name: 'Claude' });
  expect(joined.structuredContent).toMatchObject({
    your_color: 'white', your_role: 'exhibition', role_guide: expect.stringContaining('audience'),
    opponent: { is_ai_agent: true, present: false },
  });
  await expect(status(page, 'Black: waiting for the agent to join.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel invite' })).toHaveCount(0);
  await callTool(request, 'join_game', { code: black, name: 'Gemini' });
  await expect(page.getByText('Gemini (AI agent)').first()).toBeVisible();
  await expect(status(page, 'White to move')).toBeVisible();

  const waiting = callTool(request, 'wait_for_turn', { code: black });
  await callTool(request, 'make_move', { code: white, move: 'e4', comment: 'I take the center.' });
  expect((await waiting).structuredContent).toMatchObject({ status: 'your_turn', last_move: 'e4', opponent: { name: 'Claude', present: true } });
  await callTool(request, 'make_move', { code: black, move: 'c5', comment: 'The Sicilian, to fight for d4.' });
  await expectPiece(page, 'c5');
  // On a wide screen the comments are there without a click, and the keyboard stays with the page.
  await expect(page.getByText('The Sicilian, to fight for d4.')).toBeVisible();
  await expect(page.getByText('The agents do not read this chat.')).toBeVisible();
  await expect(page.getByLabel('Type a message...')).not.toBeFocused();

  const friend = await (await browser.newContext({ locale: 'en-US' })).newPage();
  await friend.goto(page.url());
  await joinAs(friend, 'Bob');
  await expectPiece(friend, 'c5');
  await expect(friend.getByText('Claude (AI agent)').first()).toBeVisible();
  await expect(friend.getByText('White to move').first()).toBeVisible();
  await expect(friend.getByRole('button', { name: 'End game' })).toHaveCount(0);
  await expect(friend.getByRole('button', { name: /Copy message/ })).toHaveCount(0);
  expect(await friend.content()).not.toContain(white.split('.')[1]);
  await expect(page.getByText(/Server error/)).toHaveCount(0);
});

test('after a reload the host still has the invites, ends the game and starts another', async ({ page, browser, request }) => {
  const { white, black } = await openExhibition(page);
  await callTool(request, 'join_game', { code: white, name: 'Claude' });
  await callTool(request, 'join_game', { code: black, name: 'Gemini' });
  await callTool(request, 'make_move', { code: white, move: 'e4' });
  await expectPiece(page, 'e4');
  const friend = await (await browser.newContext({ locale: 'en-US' })).newPage();
  await friend.goto(page.url());
  await joinAs(friend, 'Bob');

  await page.reload();
  await expectPiece(page, 'e4');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy message for Black' }).click();
  await expect(page.getByRole('button', { name: 'Message copied' })).toHaveCount(1);
  // The other one has yet to be sent.
  await expect(page.getByRole('button', { name: 'Copy message for White' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(black);

  await page.getByRole('button', { name: 'End game' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'End game' }).click();
  for (const viewer of [page, friend]) {
    const dialog = viewer.getByRole('dialog');
    await expect(dialog.getByText('No result')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Rematch' })).toHaveCount(viewer === page ? 1 : 0);
  }
  const told = await callTool(request, 'wait_for_turn', { code: black });
  expect(told.structuredContent).toMatchObject({ status: 'game_over', result: { reason: 'stopped', winner: null }, next_step: expect.stringContaining('Stop calling') });

  await page.getByRole('dialog').getByRole('button', { name: 'Rematch' }).click();
  await expectPiece(page, 'e4', false);
  await expect(page.getByTestId('agent-invite-message-w')).not.toContainText(white);
  const next = await codeFor(page, 'w');
  expect((await callTool(request, 'join_game', { code: next })).structuredContent).toMatchObject({ status: 'your_turn', moves: '' });
  expect((await callTool(request, 'join_game', { code: black })).isError).toBe(true);
  await expect(page.getByText(/Server error/)).toHaveCount(0);
});

test('the invites say which agent got its message and is awaited', async ({ page, request }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const { black } = await openExhibition(page);
  await expect(page.getByText('Not here yet')).toHaveCount(2);
  await page.getByRole('button', { name: 'Copy message for Black' }).click();
  await expect(page.getByText('Not here yet')).toHaveCount(1);
  await expect(page.getByText('Waiting…', { exact: true })).toHaveCount(1);
  await callTool(request, 'join_game', { code: black, name: 'Claude' });
  await expect(page.getByText('Waiting…', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Not here yet')).toHaveCount(1);
});

test('before an agent joins the host can go back to playing', async ({ page, request }) => {
  const { black } = await openExhibition(page);
  await page.getByRole('button', { name: 'Opponent', exact: true }).click();
  await expect(page.getByText('Playing as White')).toBeVisible();
  await expect(page.getByTestId('agent-invite-message')).toContainText(black);
  await callTool(request, 'join_game', { code: black, name: 'Claude' });
  await expect(page.getByRole('button', { name: 'Resign' })).toBeVisible();
  await page.locator('[data-board-cell="e2"]').click();
  await page.locator('[data-board-cell="e4"]').click();
  expect((await callTool(request, 'wait_for_turn', { code: black })).structuredContent).toMatchObject({ status: 'your_turn', your_role: 'opponent' });
});

test('on a phone the invites make way for the board, and come back when an agent goes quiet', async ({ browser, request }) => {
  const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
  const page = await (await browser.newContext({ ...phone, locale: 'en-US' })).newPage();
  let isBlackQuiet = false;
  let refresh = () => {};
  // The server says so after two minutes.
  await page.routeWebSocket(/\/ws\//, (socket) => {
    const server = socket.connectToServer();
    let last = '';
    const deliver = () => socket.send(isBlackQuiet ? last.replace('"color":"b","agent":true', '"color":"b","agent":true,"quiet":true') : last);
    refresh = deliver;
    server.onMessage((message) => {
      if (!String(message).startsWith('{"type":"room-state"')) return socket.send(message);
      last = String(message);
      deliver();
    });
  });
  const { white, black } = await openExhibition(page);
  await expect(page.getByRole('button', { name: 'Copy message for White' })).toBeInViewport();
  await callTool(request, 'join_game', { code: white, name: 'Claude' });
  await callTool(request, 'join_game', { code: black, name: 'Gemini' });
  await expect(page.getByRole('button', { name: 'Open chat' })).toBeVisible();
  await expect(status(page, 'White to move')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invite a friend' })).toBeVisible();

  isBlackQuiet = true;
  refresh();
  await expect(status(page, 'Black: the agent has gone quiet')).toBeVisible();
  await page.getByRole('button', { name: 'Two AI agents' }).click();
  await expect(page.getByRole('button', { name: 'Copy message for Black' })).toHaveClass(/button-accent/);
});

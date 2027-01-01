import { devices, expect, test, type Page } from '@playwright/test';
import { callTool, expectPiece, joinAs, move } from './helpers';

async function inviteAgent(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Let my AI agent play' }).click();
  const message = await page.getByTestId('agent-invite-message').textContent();
  return /([A-Z0-9]{10}\.[A-Za-z0-9]{32})/.exec(message ?? '')![1];
}

test('a player brings their own AI agent, which plays through the MCP server', async ({ page, request }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');

  await page.getByRole('button', { name: 'Let my AI agent play' }).click();
  const message = await page.getByTestId('agent-invite-message').textContent();
  const code = /code ([A-Z0-9]{10}\.[A-Za-z0-9]{32})/.exec(message ?? '')?.[1];
  expect(message).toContain('/mcp');
  expect(code).toBeTruthy();
  await expect(page.getByRole('link', { name: 'Guide for agents' })).toHaveAttribute('href', '/agents/');

  const tools = await request.post('/mcp', { data: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
  expect((await tools.json()).result.tools).toHaveLength(6);

  const joined = await callTool(request, 'join_game', { code, name: 'Claude' });
  expect(joined.structuredContent).toMatchObject({ your_color: 'black', status: 'opponent_turn' });
  await expect(page.getByText('Claude (AI agent)').first()).toBeVisible();

  await move(page, 'e2', 'e4');
  const turn = await callTool(request, 'wait_for_turn', { code });
  expect(turn.structuredContent).toMatchObject({ status: 'your_turn', last_move: 'e4' });

  const played = await callTool(request, 'make_move', { code, move: 'e5' });
  expect(played.isError).toBeUndefined();
  await expectPiece(page, 'e5');
  await expect(page.getByRole('button', { name: 'Offer draw' })).toBeDisabled();
});

test('the player and the agent talk during the game', async ({ page, request }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const code = await inviteAgent(page);
  await callTool(request, 'join_game', { code, name: 'Claude' });
  await move(page, 'e2', 'e4');
  await callTool(request, 'make_move', { code, move: 'e5', comment: 'I want my share of the center.' });

  // The chat is closed, so the button says that something came in.
  await page.getByRole('button', { name: 'Open chat, 1 new' }).click();
  await expect(page.getByText('I want my share of the center.')).toBeVisible();
  await expect(page.getByText('Claude (AI agent)').last()).toBeVisible();

  const waiting = callTool(request, 'wait_for_turn', { code });
  await page.getByLabel('Type a message...').fill('Why not c5?');
  await page.getByRole('button', { name: 'Send message' }).click();
  expect((await waiting).structuredContent).toMatchObject({ status: 'opponent_turn', messages_for_you: ['Why not c5?'] });
  await callTool(request, 'send_message', { code, text: 'That is good too: the Sicilian.' });
  await expect(page.getByText('That is good too: the Sicilian.')).toBeVisible();

  await page.getByRole('button', { name: 'Close chat' }).first().click();
  await expect(page.getByRole('button', { name: 'Open chat', exact: true })).toBeVisible();
  await callTool(request, 'resign', { code });
  await page.getByRole('dialog').getByRole('button', { name: /close/i }).first().click();
  await page.getByRole('button', { name: 'Open chat', exact: true }).click();
  await expect(page.getByText('your agent may no longer read this chat')).toBeVisible();
});

test('the player takes back a move without asking the agent, which goes on from there', async ({ page, request }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const code = await inviteAgent(page);
  await callTool(request, 'join_game', { code, name: 'Claude' });
  const undo = page.getByRole('button', { name: 'Undo Move' });
  await expect(page.getByText('Claude (AI agent)').first()).toBeVisible();
  await expect(undo).toBeDisabled();

  await move(page, 'e2', 'e4');
  await callTool(request, 'make_move', { code, move: 'e5' });
  await expectPiece(page, 'e5');
  await undo.click();
  await expectPiece(page, 'e4', false);
  await expectPiece(page, 'e5', false);
  await expect(undo).toBeDisabled();
  await expect(page.getByText(/Server error/)).toHaveCount(0);

  await move(page, 'd2', 'd4');
  const turn = await callTool(request, 'wait_for_turn', { code });
  expect(turn.structuredContent).toMatchObject({ status: 'your_turn', moves: '1. d4', moves_taken_back: true });
  await callTool(request, 'make_move', { code, move: 'd5' });
  await expectPiece(page, 'd5');
});

test('two quick taps on undo take back one move, not two', async ({ page, request }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const code = await inviteAgent(page);
  await callTool(request, 'join_game', { code });
  await move(page, 'e2', 'e4');
  await callTool(request, 'make_move', { code, move: 'e5' });
  await expectPiece(page, 'e5');
  await move(page, 'g1', 'f3');
  await callTool(request, 'make_move', { code, move: 'Nc6' });
  await expectPiece(page, 'c6');

  // Both clicks land before the server has answered.
  await page.getByRole('button', { name: 'Undo Move' }).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expectPiece(page, 'f3', false);
  expect((await callTool(request, 'get_state', { code })).structuredContent).toMatchObject({ moves: '1. e4 e5' });
});

test('the chat can be exported with the moves it is about', async ({ page, request }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const code = await inviteAgent(page);
  await callTool(request, 'join_game', { code, name: 'Claude' });
  await expect(page.getByText('Export chat')).toHaveCount(0);
  await move(page, 'e2', 'e4');
  await callTool(request, 'make_move', { code, move: 'e5', comment: 'I want my share of the center.' });

  await page.getByText('Export chat').click();
  const transcript = page.getByRole('textbox', { name: 'Chat transcript' });
  await expect(transcript).toHaveValue(/^Alice – Claude \(AI agent\)\n/);
  await expect(transcript).toHaveValue(/\d\d:\d\d \[1\.\.\. e5\] Claude \(AI agent\): I want my share of the center\.$/);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toBe('chess-chat.txt');
});

test('a reload keeps the chat with the agent, and a watcher who comes later can read it', async ({ page, browser, request }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const code = await inviteAgent(page);
  await callTool(request, 'join_game', { code, name: 'Claude' });
  await move(page, 'e2', 'e4');
  await callTool(request, 'make_move', { code, move: 'e5', comment: 'I want my share of the center.' });
  await page.getByRole('button', { name: 'Open chat, 1 new' }).click();
  await page.getByLabel('Type a message...').fill('Why not c5?');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('Why not c5?')).toBeVisible();

  await page.reload();
  // Read before the reload, so nothing is new until the agent writes again.
  await expectPiece(page, 'e5');
  await expect(page.getByText('Export chat')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open chat', exact: true })).toBeVisible();
  await callTool(request, 'send_message', { code, text: 'That is good too.' });
  await page.getByRole('button', { name: 'Open chat, 1 new' }).click();
  await expect(page.getByText('I want my share of the center.')).toBeVisible();
  // Her own message is still on her side.
  await expect(page.getByText('Why not c5?').locator('..')).toHaveClass(/items-end/);

  const watcher = await (await browser.newContext({ locale: 'en-US' })).newPage();
  await watcher.goto(page.url());
  await joinAs(watcher, 'Bob');
  await watcher.getByRole('button', { name: 'Open chat, 3 new' }).click();
  await expect(watcher.getByText('Why not c5?').locator('..')).toHaveClass(/items-start/);
  await expect(watcher.getByText('That is good too.')).toBeVisible();
});

test('what the agent wrote while the connection was lost is there once it is back', async ({ page, request }) => {
  let isOnline = true;
  let cut = () => {};
  await page.routeWebSocket(/\/ws\//, (socket) => {
    if (!isOnline) {
      void socket.close({ code: 4999 });
      return;
    }
    const server = socket.connectToServer();
    cut = () => { void server.close(); void socket.close({ code: 4999 }); };
  });
  await page.goto('/');
  await joinAs(page, 'Alice');
  const code = await inviteAgent(page);
  await callTool(request, 'join_game', { code, name: 'Claude' });
  await callTool(request, 'send_message', { code, text: 'Good luck!' });
  await page.getByRole('button', { name: 'Open chat, 1 new' }).click();
  await move(page, 'e2', 'e4');
  expect((await callTool(request, 'wait_for_turn', { code })).structuredContent).toMatchObject({ status: 'your_turn' });

  isOnline = false;
  cut();
  await callTool(request, 'make_move', { code, move: 'e5', comment: 'I want my share of the center.' });
  await expect(page.getByText('I want my share of the center.')).toHaveCount(0);
  isOnline = true;
  await expect(page.getByText('I want my share of the center.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Good luck!')).toHaveCount(1);
});

test('an agent invited as a coach stays after the game to go over it', async ({ page, request }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const code = await inviteAgent(page);
  const message = page.getByTestId('agent-invite-message');
  await expect(message).not.toContainText('coach');
  await page.getByRole('button', { name: 'Coach', exact: true }).click();
  await expect(message).toContainText('coach');
  await expect(message).toContainText(code);

  const joined = await callTool(request, 'join_game', { code, name: 'Claude' });
  expect(joined.structuredContent).toMatchObject({ your_role: 'coach', role_guide: expect.stringContaining('hint') });
  await move(page, 'e2', 'e4');
  await callTool(request, 'make_move', { code, move: 'e5' });
  await expectPiece(page, 'e5');
  await page.getByRole('button', { name: 'Resign' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Resign' }).click();
  expect((await callTool(request, 'wait_for_turn', { code })).structuredContent).toMatchObject({ status: 'game_over', review: 'open' });

  const waiting = callTool(request, 'wait_for_turn', { code });
  await page.getByRole('dialog').getByRole('button', { name: /close/i }).first().click();
  await page.getByRole('button', { name: 'Open chat' }).click();
  await expect(page.getByText('your coach is still here')).toBeVisible();
  await page.getByLabel('Type a message...').fill('Where did I go wrong?');
  await page.getByRole('button', { name: 'Send message' }).click();
  expect((await waiting).structuredContent).toMatchObject({ review: 'open', messages_for_you: ['Where did I go wrong?'] });
  await callTool(request, 'send_message', { code, text: 'You gave up too early.' });
  await expect(page.getByText('You gave up too early.')).toBeVisible();

  // The next invite asks for a coach again, also after a reload.
  await page.reload();
  await page.getByRole('dialog').getByRole('button', { name: 'Rematch' }).click();
  await expect(message).toContainText('coach');
  await expect(message).not.toContainText(code);
});

test('a rematch with an agent brings the next invite and waits for the agent', async ({ browser, request }) => {
  const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
  const page = await (await browser.newContext({ ...phone, locale: 'en-US' })).newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'My AI agent' }).click();
  await page.getByLabel('Your name').fill('Alice');
  await page.getByRole('button', { name: 'Play my AI agent' }).click();
  const message = page.getByTestId('agent-invite-message');
  const readCode = async () => /([A-Z0-9]{10}\.[A-Za-z0-9]{32})/.exec((await message.textContent()) ?? '')![1];
  const first = await readCode();
  await callTool(request, 'join_game', { code: first, name: 'Claude' });
  await expect(message).toHaveCount(0);
  await move(page, 'e2', 'e4');
  await callTool(request, 'wait_for_turn', { code: first });
  await callTool(request, 'resign', { code: first });
  await page.getByRole('dialog').getByRole('button', { name: 'Rematch' }).click();

  // The agent has stopped and its code is used up. Nothing else would bring it back.
  await expect(message).toBeInViewport();
  const second = await readCode();
  expect(second).not.toBe(first);
  await page.getByRole('button', { name: 'Hide controls' }).last().click();
  await expect(page.locator('[role=status]:not([aria-hidden=true] *)', { hasText: 'Waiting for your agent to join' })).toHaveCount(1);
  await expect(page.getByText(/Opponent disconnected/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Invite your AI agent' }).click();
  await callTool(request, 'join_game', { code: second, name: 'Claude' });
  await expect(message).toHaveCount(0);
  await move(page, 'd2', 'd4');
  expect((await callTool(request, 'wait_for_turn', { code: second })).structuredContent).toMatchObject({ status: 'your_turn', moves: '1. d4' });
});

test('a phone shows that the agent wrote something', async ({ browser, request }) => {
  const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
  const page = await (await browser.newContext({ ...phone, locale: 'en-US' })).newPage();
  await page.goto('/');
  await joinAs(page, 'Alice');
  await page.getByRole('button', { name: 'Show controls' }).click();
  const code = await inviteAgent(page);
  await callTool(request, 'join_game', { code });
  await page.getByRole('button', { name: 'Hide controls' }).last().click();
  await callTool(request, 'send_message', { code, text: 'Hello! Your move.' });
  await callTool(request, 'send_message', { code, text: 'Take the center.' });

  await page.getByRole('button', { name: 'Open chat, 2 new' }).click();
  await expect(page.getByText('Take the center.')).toBeVisible();
  await page.getByRole('button', { name: 'Close chat' }).last().click();
  await expect(page.getByRole('button', { name: 'Open chat', exact: true })).toBeVisible();
});

test('from the lobby a phone goes straight to the invite, and to the board once the agent is there', async ({ browser, request }) => {
  const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
  const page = await (await browser.newContext({ ...phone, locale: 'en-US' })).newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'My AI agent' }).click();
  await expect(page.getByText('Why did you play c5?')).toBeVisible();
  await page.getByLabel('Your name').fill('Alice');
  const start = page.getByRole('button', { name: 'Play my AI agent' });
  await expect(start).toBeInViewport({ ratio: 1 });
  await start.click();

  const message = page.getByTestId('agent-invite-message');
  await expect(message).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Copy message' })).toHaveClass(/button-accent/);
  const code = /([A-Z0-9]{10}\.[A-Za-z0-9]{32})/.exec((await message.textContent()) ?? '')![1];

  // The menu can be closed: the invite is one tap away.
  await page.getByRole('button', { name: 'Hide controls' }).last().click();
  await expect(page.locator('[role=status]:not([aria-hidden=true] *)', { hasText: 'Waiting for your agent to join' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Invite your AI agent' }).click();
  await expect(message).toBeInViewport();

  await callTool(request, 'join_game', { code, name: 'Claude' });
  await expect(message).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open chat' })).toBeVisible();
  await move(page, 'e2', 'e4');
  expect((await callTool(request, 'wait_for_turn', { code })).structuredContent).toMatchObject({ status: 'your_turn' });
});

test('once the message is copied, the invite keeps saying that it waits for the agent', async ({ browser, request }) => {
  const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
  const page = await (await browser.newContext({ ...phone, locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'My AI agent' }).click();
  await page.getByLabel('Your name').fill('Alice');
  await page.getByRole('button', { name: 'Play my AI agent' }).click();
  const waiting = page.getByText('Waiting for your agent. Paste');
  const copy = page.locator('button', { hasText: 'Copy message' });
  await expect(copy).toBeVisible();
  await expect(waiting).toHaveCount(0);

  await copy.click();
  await expect(waiting).toBeInViewport({ ratio: 1 });
  // It is still there when the button has long gone back.
  await expect(copy).toBeVisible();
  await expect(waiting).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Hide controls' }).last().click();
  await page.getByRole('button', { name: 'Invite your AI agent' }).click();
  await expect(waiting).toBeVisible();

  // The coach's message is another one, which has not been copied yet.
  await page.getByRole('button', { name: 'Coach', exact: true }).click();
  await expect(page.getByTestId('agent-invite-message')).toContainText('coach');
  await expect(waiting).toHaveCount(0);
  await copy.click();
  await expect(waiting).toBeVisible();

  const code = /([A-Z0-9]{10}\.[A-Za-z0-9]{32})/.exec((await page.getByTestId('agent-invite-message').textContent()) ?? '')![1];
  await callTool(request, 'join_game', { code, name: 'Claude' });
  await expect(waiting).toHaveCount(0);
  await expect(page.getByText('Claude (AI agent)').first()).toBeVisible();
});

test('leaving a game with an agent goes back to where it began', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'My AI agent' }).click();
  await page.getByLabel('Your name').fill('Alice');
  await page.getByRole('button', { name: 'Play my AI agent' }).click();
  await expect(page.getByTestId('agent-invite-message')).toBeVisible();
  await page.getByRole('button', { name: 'Leave room' }).click();
  await expect(page.getByRole('button', { name: 'Play my AI agent' })).toBeVisible();
});

test('the button that copies the message says so itself, and also when it could not', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'My AI agent' }).click();
  await page.getByLabel('Your name').fill('Alice');
  await page.getByRole('button', { name: 'Play my AI agent' }).click();
  const message = page.getByTestId('agent-invite-message');
  const button = page.locator('button', { hasText: 'Copy message' });
  const copied = page.locator('button', { hasText: 'Message copied' });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);

  await button.click();
  await expect(copied).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Message copied' })).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await message.textContent());
  await expect(button).toBeVisible();
  await expect(copied).toHaveCount(0);

  await page.getByRole('button', { name: 'Copy address' }).click();
  await expect(page.getByRole('button', { name: 'Address copied' })).toBeVisible();
  await expect(button).toBeVisible();

  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('refused')); });
  await button.click();
  await expect(page.locator('button', { hasText: 'Could not copy' })).toBeVisible();
  await expect(copied).toHaveCount(0);
});

test('the guide for agents is served', async ({ page }) => {
  await page.goto('/agents/');
  await expect(page.getByRole('heading', { name: 'Guide for AI agents' })).toBeVisible();
  await expect(page.getByText('https://chess.orangely.xyz/mcp').first()).toBeVisible();
});

test('there is no call with an agent, and a camera that was on goes off', async ({ page, request }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const code = await inviteAgent(page);
  await page.getByRole('button', { name: 'Enable camera and microphone' }).click();
  await expect(page.getByRole('button', { name: 'Mute microphone' })).toBeVisible();

  await callTool(request, 'join_game', { code, name: 'Claude' });
  await expect(page.getByText('Claude (AI agent)').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mute microphone' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Enable camera and microphone' })).toHaveCount(0);
  await expect(page.getByText(/Server error/)).toHaveCount(0);
});

test('a friend can have the seat after the invite is cancelled', async ({ page, browser }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const code = await inviteAgent(page);

  const friend = await (await browser.newContext()).newPage();
  await friend.goto(`/?room=${code.split('.')[0]}`);
  await joinAs(friend, 'Bob');
  await expect(friend.getByText('The free seat is kept for an AI agent.').first()).toBeVisible();

  await page.getByRole('button', { name: 'Cancel invite' }).click();
  await expect(friend.getByText('Playing as Black')).toBeVisible();
  await expect(page.getByText('Bob').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Let my AI agent play' })).toHaveCount(0);
});

test('the player can take Black and let the agent open', async ({ page, request }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const code = await inviteAgent(page);
  await page.getByRole('button', { name: 'Swap colors' }).click();
  await expect(page.getByText('Playing as Black')).toBeVisible();

  const joined = await callTool(request, 'join_game', { code });
  expect(joined.structuredContent).toMatchObject({ your_color: 'white', status: 'your_turn' });
  await callTool(request, 'make_move', { code, move: 'd4' });
  await expectPiece(page, 'd4');
  await expect(page.getByRole('button', { name: 'Swap colors' })).toBeDisabled();
  await move(page, 'd7', 'd5');
  await expectPiece(page, 'd5');
});

test('a phone shows that the agent has gone quiet', async ({ browser, request }) => {
  const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
  const page = await (await browser.newContext({ ...phone, locale: 'en-US' })).newPage();
  // The server says so after two minutes. Here it always does.
  await page.routeWebSocket(/\/ws\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => socket.send(String(message).replace('"agent":true', '"agent":true,"quiet":true')));
  });
  await page.goto('/');
  await joinAs(page, 'Alice');
  await page.getByRole('button', { name: 'Show controls' }).click();
  const code = await inviteAgent(page);
  await callTool(request, 'join_game', { code });
  await page.getByRole('button', { name: 'Hide controls' }).last().click();

  const hint = page.locator('[role=status]:not([aria-hidden=true] *)', { hasText: 'Your agent has gone quiet' });
  await expect(page.getByText('AI agent (AI agent)').first()).toBeVisible();
  await expect(hint).toHaveCount(0);
  await move(page, 'e2', 'e4');
  await expect(hint).toHaveCount(1);
  expect((await hint.boundingBox())!.height).toBeGreaterThan(30);
});

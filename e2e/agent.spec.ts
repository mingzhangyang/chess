import { expect, test, type APIRequestContext } from '@playwright/test';
import { expectPiece, joinAs, move } from './helpers';

async function callTool(request: APIRequestContext, name: string, args: Record<string, unknown>) {
  const response = await request.post('/mcp', {
    data: { jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: args } },
  });
  expect(response.status()).toBe(200);
  const body = await response.json();
  return body.result as { isError?: boolean; structuredContent: Record<string, unknown> };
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
  expect((await tools.json()).result.tools).toHaveLength(5);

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

test('the guide for agents is served', async ({ page }) => {
  await page.goto('/agents/');
  await expect(page.getByRole('heading', { name: 'Guide for AI agents' })).toBeVisible();
  await expect(page.getByText('https://chess.orangely.xyz/mcp').first()).toBeVisible();
});

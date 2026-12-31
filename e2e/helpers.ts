import { expect, type APIRequestContext, type Page } from '@playwright/test';

export async function move(page: Page, from: string, to: string): Promise<void> {
  await page.locator(`[data-board-cell="${from}"]`).click();
  await page.locator(`[data-board-cell="${to}"]`).click();
}

export async function expectPiece(page: Page, square: string, present = true): Promise<void> {
  await expect(page.locator(`[data-board-cell="${square}"] svg`)).toHaveCount(present ? 1 : 0);
}

export async function joinAs(page: Page, name: string): Promise<void> {
  await page.getByLabel('Your name').fill(name);
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('[data-board-cell="e2"]')).toBeVisible();
}

/** One of `TIME_CONTROLS`, or empty for no time limit. */
export async function pickTimeControl(page: Page, timeControl: string): Promise<void> {
  await page.locator(`input[name="time-control"][value="${timeControl}"]`).check();
}

/** A call from an AI agent. */
export async function callTool(request: APIRequestContext, name: string, args: Record<string, unknown>) {
  const response = await request.post('/mcp', {
    data: { jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: args } },
  });
  expect(response.status()).toBe(200);
  const body = await response.json();
  return body.result as { isError?: boolean; structuredContent: Record<string, unknown> };
}

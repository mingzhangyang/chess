import { expect, test, type Page } from '@playwright/test';
import { joinAs } from './helpers';

const form = (page: Page) => page.getByRole('dialog', { name: 'Send feedback' });

test('feedback is written with the keyboard alone, and arrives', async ({ page, request }) => {
  const text = `<b>The clock</b> stops ${Date.now()}`;
  await page.goto('/');
  const opener = page.getByRole('button', { name: 'Feedback' });
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(form(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(form(page)).toBeHidden();
  await expect(opener).toBeFocused();

  await page.keyboard.press('Enter');
  await form(page).getByRole('radio', { name: 'A problem' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  await page.keyboard.type(text);
  await page.keyboard.press('Tab');
  await page.keyboard.type('a@b.example');
  // All that goes along can be seen and left out.
  await expect(form(page).getByText('HeadlessChrome')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(form(page).getByRole('checkbox')).toBeFocused();
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(form(page).getByRole('status')).toContainText('Thank you');
  await page.keyboard.press('Enter');
  await expect(form(page)).toBeHidden();
  await expect(opener).toBeFocused();

  const headers = { Authorization: `Bearer ${process.env.E2E_ADMIN_KEY}` };
  const find = async () => (await (await request.get('/api/admin/feedback', { headers })).json()).feedback
    .find((item: { text: string }) => item.text === text);
  const stored = await find();
  expect(stored).toEqual({ id: stored.id, createdAt: stored.createdAt, kind: 'idea', text, email: 'a@b.example' });
  expect((await request.post('/api/admin/feedback', { headers, data: { id: stored.id } })).status()).toBe(204);
  expect((await find()).handled).toBe(true);
});

test('what was written stays when it cannot be sent, and can go by mail', async ({ page, context }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Feedback' }).click();
  await context.setOffline(true);
  await form(page).getByLabel('Your message').fill('It hangs & waits');
  await form(page).getByRole('button', { name: 'Send' }).click();
  await expect(form(page).getByRole('alert')).toContainText('still here');
  const link = await form(page).getByRole('link', { name: 'Email contact@orangely.xyz' }).getAttribute('href');
  expect(link).toMatch(/^mailto:contact@orangely\.xyz\?.*It%20hangs%20%26%20waits/);

  await form(page).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Feedback' }).click();
  await expect(form(page).getByLabel('Your message')).toHaveValue('It hangs & waits');
  await context.setOffline(false);
  await form(page).getByRole('button', { name: 'Send' }).click();
  await expect(form(page).getByRole('status')).toContainText('Thank you');
});

test('feedback from a game and from the crash screen does not hold the room id', async ({ page }) => {
  const sent: string[] = [];
  await page.route('**/api/feedback', (route) => {
    sent.push(route.request().postData()!);
    return route.fulfill({ status: 204 });
  });
  const send = async () => {
    await page.getByRole('button', { name: 'Feedback' }).click();
    await form(page).getByLabel('Your message').fill('Help');
    await form(page).getByRole('button', { name: 'Send' }).click();
    await form(page).getByRole('button', { name: 'Close' }).last().click();
  };
  await page.goto('/');
  await page.locator('input[name="time-control"][value="3+2"]').check();
  await joinAs(page, 'Alice');
  const roomId = new URL(page.url()).searchParams.get('room')!;
  await send();

  await page.evaluate(() => {
    Math.ceil = () => { throw new Error(`broken at ${window.location.href}`); };
  });
  await page.locator('[data-board-cell="e2"]').click();
  await page.locator('[data-board-cell="e4"]').click();
  await expect(page.getByRole('alert')).toContainText('Something went wrong');
  await send();

  expect(sent).toHaveLength(2);
  expect(sent[1]).toContain('broken at');
  for (const body of sent) {
    expect(JSON.parse(body).diagnostics.page).toBe('/');
    expect(body).not.toContain(roomId);
    expect(body).not.toContain('Alice');
  }
});

test('on a small phone the form fits in every language', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  for (const path of ['/', '/zh/', '/fr/', '/es/', '/ja/']) {
    await page.goto(path);
    await page.locator('.lobby-footer > button').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.y + box.height).toBeLessThanOrEqual(568);
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth), path).toBe(true);
    await dialog.getByRole('textbox').first().fill('x');
    await dialog.locator('button[type="submit"]').scrollIntoViewIfNeeded();
    await expect(dialog.locator('button[type="submit"]')).toBeInViewport();
  }
});

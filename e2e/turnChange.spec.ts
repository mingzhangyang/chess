import { expect, test, type Browser, type Page } from '@playwright/test';
import { joinAs, move, pickTimeControl } from './helpers';

interface Frame { glow: number; row: number; label: number | null; labels: number; changing: string[] }

/** Records White's side of the board on every frame, while `act` passes the turn on. */
async function record(page: Page, act: () => Promise<void>): Promise<Frame[]> {
  await page.evaluate(() => {
    const frames: unknown[] = [];
    Object.assign(window, { frames });
    const alpha = (color: string) => {
      // Near its end a transition has values such as 1.3e-9.
      const [, shown] = color.match(/[,/] ([\d.e-]+)\)/) ?? [];
      return color.startsWith('rgb(') || shown === undefined ? 1 : Number(shown);
    };
    const sample = () => {
      const row = document.querySelector('[data-player="w"]')!;
      const label = row.querySelector('.board-turn');
      const board = document.querySelector('.board-stage .chess-board-frame')!;
      const isChanging = (element: Element | null, property: string) => !!element?.getAnimations()
        .some((animation) => (animation as CSSTransition).transitionProperty === property);
      const [glow] = getComputedStyle(board).boxShadow.match(/^[a-z]+\([^)]*\)/)!;
      frames.push({
        glow: alpha(glow),
        row: alpha(getComputedStyle(row).backgroundColor),
        label: label && Number(getComputedStyle(label).opacity),
        labels: document.querySelectorAll('.board-turn:not([data-leaving])').length,
        changing: [
          ...(isChanging(board, 'box-shadow') ? ['glow'] : []),
          ...(isChanging(row, 'background-color') ? ['row'] : []),
          ...(isChanging(label, 'opacity') ? ['label'] : []),
        ],
      });
      requestAnimationFrame(sample);
    };
    sample();
  });
  await act();
  await expect(page.locator('[data-player="w"] .board-turn')).toHaveCount(0);
  await page.waitForTimeout(300);
  return page.evaluate(() => (window as unknown as { frames: Frame[] }).frames);
}

/** A game in which White is to move and Black will not answer. */
async function startGame(page: Page, browser: Browser, timeControl = ''): Promise<void> {
  await page.goto('/');
  if (timeControl) await pickTimeControl(page, timeControl);
  await joinAs(page, 'Alice');
  await expect(page).toHaveURL(/\?room=/);
  const guest = await (await browser.newContext({ locale: 'en-US' })).newPage();
  await guest.goto(page.url());
  await joinAs(guest, 'Bob');
  await expect(page.locator('[data-player="w"] .board-turn')).toHaveText(/Your turn/);
  await expect(page.locator('.board-stage')).toHaveAttribute('data-turn', 'you');
  // Let the display settle.
  await page.waitForTimeout(500);
}

const between = (values: (number | null)[], low: number, high: number) =>
  values.filter((value) => value !== null && value > low && value < high).length;

test('the turn passes to the other side in one gradual change', async ({ page, browser }) => {
  await startGame(page, browser);
  const frames = await record(page, () => move(page, 'e2', 'e4'));

  // The frame, the row and the label change gradually, and together. Asks for the transitions,
  // because a slow machine may draw no frame in between.
  expect(frames.map((frame) => frame.changing)).toContainEqual(['glow', 'row', 'label']);
  // They never go back on the way, and only one side is announced at a time.
  const glows = frames.map((frame) => frame.glow);
  expect(glows.every((glow, index) => index === 0 || glow <= glows[index - 1] + 0.001)).toBe(true);
  expect(Math.max(...frames.map((frame) => frame.labels))).toBe(1);
  expect(frames[0]).toMatchObject({ label: 1, labels: 1 });
  expect(glows[0]).toBeGreaterThan(0.3);
  expect(frames.at(-1)).toMatchObject({ glow: 0, row: 0, label: null, labels: 1 });
});

test('the frame, the rows and the labels change at the same pace, after the piece has set off', async ({ page }) => {
  await page.goto('/');
  await joinAs(page, 'Alice');
  const timing = (selector: string) => page.locator(selector).first().evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.transitionDuration.split(', ')[0], style.transitionDelay.split(', ')[0]];
  });
  const frame = await timing('.board-stage .chess-board-frame');
  // A reply within the delay leaves the display as it was instead of flashing.
  expect(parseFloat(frame[1])).toBeGreaterThanOrEqual(0.1);
  expect(await timing('.board-player')).toEqual(frame);
  expect(await timing('.board-turn')).toEqual(frame);
});

test('the board glows on your turn, without a line around it', async ({ page, browser }) => {
  await startGame(page, browser);
  const shadow = await page.locator('.board-stage .chess-board-frame').evaluate((board) => getComputedStyle(board).boxShadow);
  // Offsets, blur and spread of the first shadow: a blur of 0 would be a line.
  const [, blur] = /^[^)]*\) 0px 0px ([\d.]+)px/.exec(shadow)!;
  expect(parseFloat(blur)).toBeGreaterThan(8);
});

test('with reduced motion the turn changes at once', async ({ page, browser }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await startGame(page, browser);
  const frames = await record(page, () => move(page, 'e2', 'e4'));
  expect(frames.at(-1)!.glow).toBe(0);
  // Only the full glow or none.
  expect(new Set(frames.map((frame) => frame.glow)).size).toBe(2);
  expect(between(frames.map((frame) => frame.label), 0.05, 0.95)).toBe(0);
  expect(frames.flatMap((frame) => frame.changing)).toEqual([]);
});

test('the clock and the label stay in place while the label fades', async ({ page, browser }) => {
  await startGame(page, browser, '5+3');
  await page.evaluate(() => {
    const places = new Set<string>();
    Object.assign(window, { places });
    const sample = () => {
      const row = document.querySelector('[data-player="w"]')!;
      for (const selector of ['.board-turn', '[role="timer"]']) {
        const element = row.querySelector(selector);
        if (element) places.add(`${selector} ${Math.round(element.getBoundingClientRect().left)}`);
      }
      requestAnimationFrame(sample);
    };
    sample();
  });
  await move(page, 'e2', 'e4');
  await expect(page.locator('[data-player="w"] .board-turn')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { places: Set<string> }).places.size)).toBe(2);
});

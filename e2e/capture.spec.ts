import { expect, test, type Page } from '@playwright/test';
import { expectPiece, joinAs, move } from './helpers';

// Requests that a service worker answers never reach page.route.
test.use({ serviceWorkers: 'block' });

/** A piece that leaves the board, as seen in one frame. */
interface Sighting {
  square: string;
  piece: string;
  /** The same piece on the square itself, which the leaving one stands in for. */
  twin: boolean;
  /** What its place beside the board says meanwhile, or nothing while it is still empty. */
  tray: string;
  /** The distance from the middle of the square it stood on, and from its place beside the board, in squares. */
  fromSquare: number;
  fromTray: number;
}
interface Sound {
  file: string;
  /** Milliseconds since the pointer was released. */
  after: number;
}
type Recorder = typeof window & { leaving: Sighting[]; sounds: Sound[] };

const KNIGHT_TAKES_PAWN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R_w_KQkq_-_0_1';
const EN_PASSANT = '4k3/8/8/3pP3/8/8/8/4K3_w_-_d6_0_1';

/** Notes what leaves the board and what is heard. */
async function record(page: Page) {
  await page.addInitScript(() => {
    const recorder = window as Recorder;
    recorder.leaving = [];
    recorder.sounds = [];
    let released = 0;
    window.addEventListener('pointerup', () => { released = performance.now(); }, true);
    HTMLMediaElement.prototype.play = function play() {
      recorder.sounds.push({ file: this.src.split('/').pop()!, after: performance.now() - released });
      return Promise.resolve();
    };
    const visible = (element: Element) => getComputedStyle(element).visibility !== 'hidden';
    const middle = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2, width };
    };
    const watch = () => {
      for (const element of document.querySelectorAll<HTMLElement>('.leaving-piece')) {
        const { from: square, taken: piece } = element.dataset as { from: string; taken: string };
        const cell = document.querySelector(`[data-board-cell="${square}"]`)!;
        const tray = document.querySelector(`[data-captures="${piece}"]`)!;
        const at = middle(element.querySelector('image, svg')!);
        const unit = middle(cell).width;
        const distance = (other: Element) => {
          const { x, y } = middle(other);
          return Math.hypot(x - at.x, y - at.y) / unit;
        };
        recorder.leaving.push({
          square,
          piece,
          twin: [...cell.querySelectorAll(`[data-piece="${piece}"]`)].some(visible),
          tray: visible(tray) ? tray.parentElement!.textContent! : '',
          fromSquare: distance(cell),
          fromTray: distance(tray),
        });
      }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
}

/** A game against a computer that answers with `reply` after a while. Later moves stay unanswered. */
async function start(page: Page, fen: string, { view = 'flat', reply = '', after = 700 } = {}) {
  await page.route('**/chessAiWorker*', route => route.fulfill({
    contentType: 'text/javascript',
    headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' },
    body: reply ? `self.onmessage = ({ data }) => {
      if (data.type !== 'compute-best-move') return;
      self.onmessage = null;
      setTimeout(() => self.postMessage({
        type: 'best-move-result', requestId: data.requestId, fen: data.fen, bestMove: '${reply}' }), ${after});
    };` : '',
  }));
  await record(page);
  await page.addInitScript(saved => localStorage.setItem('chess.boardAppearance', saved), JSON.stringify({ view }));
  await page.goto(`/?fen=${fen}`);
  await page.getByRole('button', { name: 'Play the computer from here' }).click();
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('[data-board-cell="e1"] svg')).toBeVisible();
}

async function drag(page: Page, from: string, to: string) {
  const [start, end] = await Promise.all([from, to].map(async square => {
    const box = (await page.locator(`[data-square="${square}"]`).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.mouse.up();
}

const leaving = (page: Page) => page.evaluate(() => (window as Recorder).leaving);
const gone = (page: Page) => expect(page.locator('.leaving-piece')).toHaveCount(0);

/** Every frame shows the piece once, from its square to its place beside the board, which counts it only then. */
function expectFlight(seen: Sighting[], square: string, piece: string, tray = '') {
  const flight = seen.filter(sighting => sighting.piece === piece);
  expect(flight.length).toBeGreaterThan(3);
  for (const sighting of flight) expect(sighting).toMatchObject({ square, twin: false, tray });
  expect(flight[0].fromSquare).toBeLessThan(0.7);
  expect(flight.at(-1)!.fromTray).toBeLessThan(0.3);
}

for (const view of ['flat', 'tilted']) {
  for (const [how, take] of [['a click', move], ['a drop', drag]] as const) {
    test(`a piece taken by ${how} leaves the ${view} board for the captures beside it`, async ({ page }) => {
      await start(page, KNIGHT_TAKES_PAWN, { view });
      await take(page, 'f3', 'e5');
      await expect.poll(async () => (await leaving(page)).length).toBeGreaterThan(0);
      await gone(page);
      await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveAttribute('data-piece', 'wN');
      await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveCSS('visibility', 'visible');
      await expect(page.locator('[data-player="w"] [data-captures="bP"]')).toBeVisible();
      expectFlight(await leaving(page), 'e5', 'bP');
    });
  }
}

test('a capture is heard when the pieces meet: after the slide, or at once when dropped', async ({ page }) => {
  await start(page, KNIGHT_TAKES_PAWN);
  const heard = async () => {
    await expect.poll(() => page.evaluate(() => (window as Recorder).sounds.length)).toBe(1);
    return page.evaluate(() => (window as Recorder).sounds.pop()!);
  };
  await move(page, 'f3', 'e5');
  const slid = await heard();
  expect(slid.file).toBe('capture.wav');
  expect(slid.after).toBeGreaterThan(90);

  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect(page.locator('[data-board-cell="f3"] svg')).toBeVisible();
  await gone(page);
  await drag(page, 'f3', 'e5');
  const dropped = await heard();
  expect(dropped.file).toBe('capture.wav');
  expect(dropped.after).toBeLessThan(90);
});

test('a piece that the computer takes leaves as well, and a quiet move takes nothing', async ({ page }) => {
  await start(page, KNIGHT_TAKES_PAWN, { reply: 'Nxe5' });
  await move(page, 'f3', 'e5');
  await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveAttribute('data-piece', 'bN');
  await gone(page);
  await expect(page.locator('[data-player="b"] [data-captures="wN"]')).toBeVisible();
  expectFlight(await leaving(page), 'e5', 'bP');
  expectFlight(await leaving(page), 'e5', 'wN');

  await page.evaluate(() => { (window as Recorder).leaving = []; });
  await move(page, 'd2', 'd4');
  await expectPiece(page, 'd4');
  expect(await leaving(page)).toEqual([]);
});

test('a quick answer does not cut off the piece that is still on its way', async ({ page }) => {
  await start(page, KNIGHT_TAKES_PAWN, { reply: 'Nxe5', after: 0 });
  await drag(page, 'f3', 'e5');
  await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveAttribute('data-piece', 'bN');
  await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveCSS('visibility', 'visible');
  await gone(page);
  const seen = await leaving(page);
  // The knight is taken on the same square, so the pawn is only checked for where it ends.
  expect(seen.filter(({ piece }) => piece === 'bP').at(-1)!.fromTray).toBeLessThan(0.3);
  expectFlight(seen, 'e5', 'wN');
});

test('a second pawn is added to the first one when it arrives', async ({ page }) => {
  await start(page, '4k3/8/8/2p5/1P1p4/8/8/3RK3_w_-_-_0_1', { reply: 'Ke7', after: 0 });
  const tray = page.locator('[data-player="w"] [title="pawn"]');
  await move(page, 'b4', 'c5');
  await expect(tray).toHaveText('pawn');
  await gone(page);
  await expectPiece(page, 'e7');
  await page.evaluate(() => { (window as Recorder).leaving = []; });
  await move(page, 'd1', 'd4');
  await expect(tray).toHaveText('pawn2');
  await gone(page);
  expectFlight(await leaving(page), 'd4', 'bP', 'pawn');
});

test('a piece taken with mate lands in its place, although the result makes the board smaller', async ({ page }) => {
  await start(page, '3r3k/6pp/8/8/8/8/8/3RK3_w_-_-_0_1');
  const width = async () => (await page.locator('[data-board-cell="d8"]').boundingBox())!.width;
  const before = await width();
  await move(page, 'd1', 'd8');
  await expect(page.locator('.board-result')).toBeVisible();
  await expect(page.locator('[data-player="w"] [data-captures="bR"]')).toBeVisible();
  await gone(page);
  expect(await width()).toBeLessThan(before);
  expectFlight(await leaving(page), 'd8', 'bR');
});

test('your own capture in a room does not wait for the room to confirm it', async ({ page: alice, browser }) => {
  await record(alice);
  await alice.goto('/');
  await joinAs(alice, 'Alice');
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
  const bob = await context.newPage();
  await record(bob);
  await bob.goto(alice.url());
  await joinAs(bob, 'Bob');
  await move(alice, 'e2', 'e4');
  await expectPiece(bob, 'e4');
  await move(bob, 'd7', 'd5');
  await expectPiece(alice, 'd5');
  await move(alice, 'e4', 'd5');
  for (const page of [alice, bob]) {
    await expect(page.locator('[data-player="w"] [data-captures="bP"]')).toBeVisible();
    await gone(page);
    expectFlight(await leaving(page), 'd5', 'bP');
  }
  await context.close();
});

test('a pawn taken in passing leaves from its own square', async ({ page }) => {
  await start(page, EN_PASSANT);
  await move(page, 'e5', 'd6');
  await expectPiece(page, 'd6');
  await expectPiece(page, 'd5', false);
  await gone(page);
  expectFlight(await leaving(page), 'd5', 'bP');
});

test('undoing a capture brings the piece back at once', async ({ page }) => {
  await start(page, KNIGHT_TAKES_PAWN);
  await move(page, 'f3', 'e5');
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveAttribute('data-piece', 'bP');
  await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveCSS('visibility', 'visible');
  await gone(page);
  await expect(page.locator('[data-captures]')).toHaveCount(0);
});

test('nothing flies off with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page, KNIGHT_TAKES_PAWN);
  await move(page, 'f3', 'e5');
  await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveAttribute('data-piece', 'wN');
  await expect(page.locator('[data-player="w"] [data-captures="bP"]')).toBeVisible();
  expect(await leaving(page)).toEqual([]);
});

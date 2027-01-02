import { expect, test, type Page } from '@playwright/test';
import { expectPiece, move } from './helpers';

// Requests that a service worker answers never reach page.route.
test.use({ serviceWorkers: 'block' });

/** What was seen on the board, frame by frame. */
interface Sighting {
  square: string;
  piece: string;
  /** The same piece on the square itself, which the leaving one stands in for. */
  twin: boolean;
}
interface Sound {
  file: string;
  /** Milliseconds since the pointer was released. */
  after: number;
}
type Recorder = typeof window & { leaving: Sighting[]; sounds: Sound[] };

const KNIGHT_TAKES_PAWN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R_w_KQkq_-_0_1';
const EN_PASSANT = '4k3/8/8/3pP3/8/8/8/4K3_w_-_d6_0_1';

/** A game against a computer that answers with `reply`, or never. */
async function start(page: Page, fen: string, { view = 'flat', reply = '' } = {}) {
  await page.route('**/chessAiWorker*', route => route.fulfill({
    contentType: 'text/javascript',
    headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' },
    body: reply ? `self.onmessage = ({ data }) => data.type === 'compute-best-move' && setTimeout(() => self.postMessage({
      type: 'best-move-result', requestId: data.requestId, fen: data.fen, bestMove: '${reply}' }), 700);` : '',
  }));
  await page.addInitScript(saved => {
    localStorage.setItem('chess.boardAppearance', saved);
    const recorder = window as Recorder;
    recorder.leaving = [];
    recorder.sounds = [];
    let released = 0;
    window.addEventListener('pointerup', () => { released = performance.now(); }, true);
    HTMLMediaElement.prototype.play = function play() {
      recorder.sounds.push({ file: this.src.split('/').pop()!, after: performance.now() - released });
      return Promise.resolve();
    };
    const watch = () => {
      for (const element of document.querySelectorAll<HTMLElement>('.captured-piece')) {
        const cell = element.closest<HTMLElement>('[data-board-cell]')!;
        const piece = element.dataset.captured!;
        const twin = [...cell.querySelectorAll(`[data-piece="${piece}"]`)]
          .some(other => getComputedStyle(other).visibility !== 'hidden');
        recorder.leaving.push({ square: cell.dataset.boardCell!, piece, twin });
      }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  }, JSON.stringify({ view }));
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
const gone = (page: Page) => expect(page.locator('.captured-piece')).toHaveCount(0);

for (const view of ['flat', 'tilted']) {
  for (const [how, take] of [['a click', move], ['a drop', drag]] as const) {
    test(`a piece taken by ${how} leaves the ${view} board once`, async ({ page }) => {
      await start(page, KNIGHT_TAKES_PAWN, { view });
      await take(page, 'f3', 'e5');
      await expect.poll(async () => (await leaving(page)).length).toBeGreaterThan(0);
      await gone(page);
      await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveAttribute('data-piece', 'wN');
      await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveCSS('visibility', 'visible');
      for (const seen of await leaving(page)) expect(seen).toEqual({ square: 'e5', piece: 'bP', twin: false });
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
  expect([...new Set((await leaving(page)).map(seen => seen.piece))]).toEqual(['bP', 'wN']);

  await page.evaluate(() => { (window as Recorder).leaving = []; });
  await move(page, 'd2', 'd4');
  await expectPiece(page, 'd4');
  expect(await leaving(page)).toEqual([]);
});

test('a pawn taken in passing leaves from its own square', async ({ page }) => {
  await start(page, EN_PASSANT);
  await move(page, 'e5', 'd6');
  await expectPiece(page, 'd6');
  await expectPiece(page, 'd5', false);
  const seen = await leaving(page);
  expect(seen.length).toBeGreaterThan(0);
  for (const sighting of seen) expect(sighting).toEqual({ square: 'd5', piece: 'bP', twin: false });
});

test('undoing a capture brings the piece back at once', async ({ page }) => {
  await start(page, KNIGHT_TAKES_PAWN);
  await move(page, 'f3', 'e5');
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveAttribute('data-piece', 'bP');
  await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveCSS('visibility', 'visible');
  await gone(page);
});

test('nothing flies off with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page, KNIGHT_TAKES_PAWN);
  await move(page, 'f3', 'e5');
  await expect(page.locator('[data-board-cell="e5"] [data-piece]')).toHaveAttribute('data-piece', 'wN');
  expect(await leaving(page)).toEqual([]);
});

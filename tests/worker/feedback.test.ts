import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../../worker/src/index';
import { FEEDBACK_TTL_MS, FeedbackDurableObject, MAX_FEEDBACK_PER_DAY } from '../../worker/src/FeedbackDurableObject';
import { MAX_FEEDBACK_LENGTH, type StoredFeedback } from '../../shared/feedback';
import { MockDurableObjectState } from './roomHarness';

const KEY = 'k'.repeat(64);
const DAY_MS = 86_400_000;
const BUG = { kind: 'bug', text: 'The clock stops.\nAfter undo.' };
const DIAGNOSTICS = { version: '1', page: '/zh/', browser: 'Test/1', language: 'zh', screen: '390 × 844', errors: '' };

function createSite({ key = KEY as string | null, allowed = true, email = undefined as unknown, notifyTo = undefined as string | undefined } = {}) {
  const state = new MockDurableObjectState();
  const feedback = new FeedbackDurableObject(state as unknown as DurableObjectState);
  const limitKeys: string[] = [];
  const background: Promise<unknown>[] = [];
  const ctx = { waitUntil: (work: Promise<unknown>) => { background.push(work); } } as unknown as ExecutionContext;
  const env = {
    ALLOWED_ORIGINS: 'https://chess.example',
    ADMIN_KEY: key ?? undefined,
    EMAIL: email,
    FEEDBACK_NOTIFY_TO: notifyTo,
    FEEDBACK_LIMIT: { limit: async ({ key: address }: { key: string }) => { limitKeys.push(address); return { success: allowed }; } },
    FEEDBACK: {
      idFromName: (name: string) => ({ name }),
      get: () => ({ fetch: (input: string, init?: RequestInit) => feedback.fetch(new Request(input, init)) }),
    },
  } as any;
  const admin = (method: string, body?: unknown, authorization = `Bearer ${KEY}`) => app.fetch(
    new Request('https://chess.example/api/admin/feedback', { method, headers: { Authorization: authorization }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
  return {
    state,
    feedback,
    limitKeys,
    admin,
    background,
    send(body: unknown, { headers = {}, method = 'POST' }: { headers?: Record<string, string>; method?: string } = {}) {
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      return app.fetch(new Request('https://chess.example/api/feedback', {
        method,
        headers: {
          Origin: 'https://chess.example', 'Content-Length': String(new TextEncoder().encode(text).length),
          'CF-Connecting-IP': '192.0.2.1', 'User-Agent': 'Secret/1', ...headers,
        },
        body: method === 'POST' ? text : undefined,
      }), env, ctx);
    },
    async list() {
      return (await (await admin('GET')).json() as { feedback: StoredFeedback[] }).feedback;
    },
  };
}

test('feedback is stored as it was sent, and nothing about the sender is added', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-06T12:00:00Z') });
  const { send, list, limitKeys } = createSite();
  assert.equal((await send({ ...BUG, email: ' a@b.example ', diagnostics: DIAGNOSTICS })).status, 204);
  t.mock.timers.tick(1_000);
  assert.equal((await send({ kind: 'idea', text: ' <b>棋</b> ', email: '', nickname: 'Alice', diagnostics: { ...DIAGNOSTICS, roomId: 'X' } })).status, 204);

  const [newest, oldest] = await list();
  assert.deepEqual(oldest, { id: oldest.id, createdAt: '2027-01-06T12:00:00.000Z', ...BUG, email: 'a@b.example', diagnostics: DIAGNOSTICS });
  assert.deepEqual(newest, { id: newest.id, createdAt: '2027-01-06T12:00:01.000Z', kind: 'idea', text: '<b>棋</b>', diagnostics: DIAGNOSTICS });
  assert.notEqual(newest.id, oldest.id);
  assert.deepEqual(limitKeys, ['192.0.2.1', '192.0.2.1']);
  assert.doesNotMatch(JSON.stringify([newest, oldest]), /192\.0\.2|Secret|Alice|roomId/);
});

test('control characters, which could steer a terminal, are dropped', async () => {
  const { send, list } = createSite();
  await send({ kind: 'bug', text: 'a\u001b[2Jb\u0007\n\tc\u009b\u202ed', diagnostics: { ...DIAGNOSTICS, errors: '\u001b]0;x\u0007' } });
  const [stored] = await list();
  assert.equal(stored.text, 'a[2Jb\n\tcd');
  assert.equal(stored.diagnostics?.errors, ']0;x');
});

test('malformed, foreign, oversized and too frequent feedback is refused', async () => {
  const { send, list } = createSite();
  for (const body of [
    'not json', 'null', {}, { kind: 'bug' }, { kind: 'bug', text: '  ' }, { kind: 'spam', text: 'x' },
    { ...BUG, text: 'x'.repeat(MAX_FEEDBACK_LENGTH + 1) }, { ...BUG, email: 'no address' }, { ...BUG, email: 5 },
    { ...BUG, diagnostics: 'text' }, { ...BUG, diagnostics: { ...DIAGNOSTICS, errors: 5 } },
  ]) {
    assert.equal((await send(body)).status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal((await send(BUG, { headers: { Origin: 'https://attacker.example' } })).status, 403);
  assert.equal((await send({ ...BUG, diagnostics: { ...DIAGNOSTICS, errors: 'x'.repeat(40_000) } })).status, 413);
  assert.equal((await send(BUG, { method: 'GET' })).status, 405);
  assert.equal((await createSite({ allowed: false }).send(BUG)).status, 429);
  assert.deepEqual(await list(), []);
});

test('the longest text in any language fits', async () => {
  const { send, list } = createSite();
  assert.equal((await send({ ...BUG, text: '棋'.repeat(MAX_FEEDBACK_LENGTH) })).status, 204);
  assert.equal((await list())[0].text.length, MAX_FEEDBACK_LENGTH);
});

test('a bot that fills in the hidden field learns nothing and leaves nothing', async () => {
  const { send, list } = createSite();
  assert.equal((await send({ ...BUG, website: 'https://spam.example' })).status, 204);
  assert.deepEqual(await list(), []);
  assert.equal((await send({ ...BUG, website: '' })).status, 204);
  assert.equal((await list()).length, 1);
});

test('feedback is deleted after 180 days', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-06T12:00:00Z') });
  assert.equal(FEEDBACK_TTL_MS, 180 * DAY_MS);
  const { send, list, state, feedback } = createSite();
  const first = Date.now();
  await send(BUG);
  t.mock.timers.tick(DAY_MS);
  await send({ ...BUG, text: 'later' });
  assert.equal(state.storage.alarmAt, first + FEEDBACK_TTL_MS);

  t.mock.timers.setTime(state.storage.alarmAt!);
  await feedback.alarm();
  assert.deepEqual((await list()).map(({ text }) => text), ['later']);
  assert.equal(state.storage.alarmAt, first + DAY_MS + FEEDBACK_TTL_MS);

  t.mock.timers.setTime(state.storage.alarmAt!);
  state.storage.alarmAt = null;
  await feedback.alarm();
  assert.deepEqual(await list(), []);
  assert.equal(state.storage.alarmAt, null);
});

test('a flood from many addresses stops at the limit of the day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-06T12:00:00Z') });
  const { send } = createSite();
  for (let i = 0; i < MAX_FEEDBACK_PER_DAY; i += 1) assert.equal((await send(BUG)).status, 204);
  assert.equal((await send(BUG)).status, 503);
  t.mock.timers.tick(DAY_MS);
  assert.equal((await send(BUG)).status, 204);
});

test('feedback can be marked as handled, with the key only', async () => {
  const { send, list, admin } = createSite();
  await send(BUG);
  const [{ id }] = await list();
  assert.equal((await admin('POST', { id }, 'Bearer wrong')).status, 401);
  assert.equal((await list())[0].handled, undefined);
  assert.equal((await admin('POST', { id })).status, 204);
  assert.equal((await list())[0].handled, true);
  assert.equal((await admin('POST', { id: 'nope' })).status, 404);
  assert.equal((await admin('POST', { id: 5 })).status, 400);
  assert.equal((await admin('PUT')).status, 405);
  assert.equal((await createSite({ key: null }).admin('GET')).status, 404);
});

test('feedback can be deleted early, when its writer asks for that', async () => {
  const { send, list, admin } = createSite();
  await send(BUG);
  const [{ id }] = await list();
  assert.equal((await admin('DELETE', { id }, 'Bearer wrong')).status, 401);
  assert.equal((await admin('DELETE', { id })).status, 204);
  assert.deepEqual(await list(), []);
  assert.equal((await admin('DELETE', { id })).status, 404);
});

test('the owner gets a mail without the feedback in it, if that is set up', async () => {
  const mails: Record<string, unknown>[] = [];
  const { send, background } = createSite({ email: { send: async (mail: Record<string, unknown>) => { mails.push(mail); } }, notifyTo: 'owner@example.com' });
  await send({ ...BUG, email: 'a@b.example' });
  await Promise.all(background);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'owner@example.com');
  // The copy in a mailbox would outlive the 180 days.
  assert.doesNotMatch(JSON.stringify(mails), /clock stops|a@b\.example/);
});

test('feedback is kept when the mail fails or is not set up', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  const failing = createSite({ email: { send: async () => { throw new Error('E_SENDER_NOT_VERIFIED'); } }, notifyTo: 'owner@example.com' });
  assert.equal((await failing.send(BUG)).status, 204);
  await Promise.all(failing.background);
  assert.equal((await failing.list()).length, 1);
  assert.equal(JSON.parse(log.mock.calls[0].arguments[0]).event, 'feedback-mail-failed');
  assert.doesNotMatch(String(log.mock.calls[0].arguments[0]), /owner@/);

  for (const options of [{ notifyTo: 'owner@example.com' }, { email: { send: () => assert.fail() } }]) {
    const site = createSite(options);
    assert.equal((await site.send(BUG)).status, 204);
    await Promise.all(site.background);
    assert.equal((await site.list()).length, 1);
  }
});

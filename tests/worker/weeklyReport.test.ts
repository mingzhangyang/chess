import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import app from '../../worker/src/index';
import { FeedbackDurableObject } from '../../worker/src/FeedbackDurableObject';
import { UsageDurableObject } from '../../worker/src/UsageDurableObject';
import { MockDurableObjectState } from './roomHarness';

const MONDAY = Date.parse('2027-01-11T13:07:00Z');
const OWNER = 'owner@example.com';

interface Mail { to: string; subject: string; text: string; html: string }

async function createSite({ sendTo = OWNER as string | null, fail = undefined as Error | undefined } = {}) {
  const usageState = new MockDurableObjectState();
  await usageState.storage.put('day:2026-12-30', { 'match/entered': 4 });
  await usageState.storage.put('day:2027-01-04', { 'match/entered': 6, 'match/matched': 3 });
  await usageState.storage.put('day:2027-01-11', { 'match/entered': 50 });
  const feedbackState = new MockDurableObjectState();
  for (const [id, createdAt, handled] of [['a', '2027-01-03T23:59:00.000Z'], ['b', '2027-01-04T00:00:00.000Z'], ['c', '2027-01-10T23:59:00.000Z', true], ['d', '2027-01-11T00:30:00.000Z']] as const) {
    await feedbackState.storage.put(`feedback:${id}`, { id, createdAt, kind: 'bug', text: 'My secret', email: 'player@example.com', handled });
  }
  const serve = (object: { fetch(request: Request): Promise<Response> }) => ({
    idFromName: (name: string) => ({ name }),
    get: () => ({ fetch: (input: string, init?: RequestInit) => object.fetch(new Request(input, init)) }),
  });
  const mails: Mail[] = [];
  const env = {
    WEEKLY_REPORT_TO: sendTo ?? undefined,
    EMAIL: { send: async (mail: Mail) => { if (fail) throw fail; mails.push(mail); } },
    USAGE: serve(new UsageDurableObject(usageState as unknown as DurableObjectState)),
    FEEDBACK: serve(new FeedbackDurableObject(feedbackState as unknown as DurableObjectState)),
  } as any;
  const runCron = () => app.scheduled!({ scheduledTime: MONDAY, cron: '7 13 * * MON' }, env, { waitUntil: () => undefined } as unknown as ExecutionContext);
  return { env, mails, runCron };
}

test('on Mondays the owner gets the week that is over, next to the one before', async () => {
  const { mails, runCron } = await createSite();
  await runCron();
  assert.equal(mails.length, 1);
  const [{ to, subject, text, html }] = mails;
  assert.equal(to, OWNER);
  assert.match(subject, /2027-01-04/);
  assert.match(text, /2027-01-04 to 2027-01-10/);
  assert.match(text, /entered the queue +6 +4\n/);
  // Only a fixed-width font keeps the columns in line.
  assert.match(html, /^<pre[^>]*>[^<]*entered the queue +6 +4\n[^<]*<\/pre>$/);
});

test('the weekly mail says how much feedback there is, but not what it says or who wrote it', async () => {
  const { mails, runCron } = await createSite();
  await runCron();
  assert.match(mails[0].text, /Feedback: 2 in that week, 3 not handled yet/);
  assert.match(mails[0].text, /npm run feedback/);
  assert.doesNotMatch(JSON.stringify(mails), /My secret|player@example/);
});

test('without an address or without mail nothing is sent', async () => {
  const unset = await createSite({ sendTo: null });
  await unset.runCron();
  assert.deepEqual(unset.mails, []);
  const withoutMail = await createSite();
  delete withoutMail.env.EMAIL;
  await withoutMail.runCron();
});

test('a mail that fails is logged without the address', async () => {
  const error = mock.method(console, 'error', () => undefined);
  const { runCron } = await createSite({ fail: Object.assign(new Error(`${OWNER} is not verified`), { code: 'E_RECIPIENT_NOT_ALLOWED' }) });
  await runCron();
  assert.equal(error.mock.callCount(), 1);
  const logged = String(error.mock.calls[0].arguments[0]);
  assert.match(logged, /owner-mail-failed.*E_RECIPIENT_NOT_ALLOWED/);
  assert.doesNotMatch(logged, /example\.com/);
  error.mock.restore();
});

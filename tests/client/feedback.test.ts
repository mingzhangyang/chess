import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CrashScreen } from '../../src/components/ErrorBoundary';
import { FeedbackForm } from '../../src/components/Feedback';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { SUPPORTED_LANGUAGES } from '../../src/i18n/language';
import { translate } from '../../src/i18n/translations';
import { DIAGNOSTIC_FIELDS, FEEDBACK_KINDS, MAX_FEEDBACK_LENGTH } from '../../shared/feedback';
import { describeScreen, feedbackMailLink, sendFeedback } from '../../src/utils/feedback';

const DIAGNOSTICS = { version: '1', page: '/zh/', browser: 'Test/1', language: 'zh', screen: '390 × 844', errors: 'render-failed: <boom>' };

const render = (element: React.ReactElement) => renderToStaticMarkup(createElement(I18nProvider, null, element));
const form = () => render(createElement(FeedbackForm, { diagnostics: DIAGNOSTICS, onClose: () => undefined }));

test('the form shows all that goes along, and lets the visitor leave it out', () => {
  const html = form();
  for (const text of ['/zh/', 'Test/1', '390 × 844', 'render-failed: &lt;boom&gt;']) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /<input[^>]*type="checkbox"[^>]*checked/);
  assert.match(html, new RegExp(`<textarea[^>]*maxlength="${MAX_FEEDBACK_LENGTH}"`, 'i'));
  assert.match(html, /<input[^>]*type="email"/);
  for (const kind of FEEDBACK_KINDS) assert.match(html, new RegExp(`type="radio"[^>]*value="${kind}"|value="${kind}"[^>]*type="radio"`));
});

test('the trap for bots is out of reach for people', () => {
  const trap = form().match(/<div[^>]*aria-hidden="true"[^>]*>(?:(?!<\/div>).)*name="website"[^>]*>/)?.[0] ?? '';
  assert.match(trap, /tabindex="-1"/i);
  assert.match(trap, /autocomplete="off"/i);
});

test('the crash screen leads to the form', () => {
  assert.match(render(createElement(CrashScreen)), new RegExp(translate('en', 'feedback.report')));
});

test('every word of the form is there in every language', () => {
  const keys = ['report', 'short', 'title', 'kind', 'text', 'email', 'emailHelp', 'include', 'noErrors', 'send', 'sending', 'sent', 'failed', 'byMail',
    ...FEEDBACK_KINDS.map((kind) => `kinds.${kind}`), ...DIAGNOSTIC_FIELDS.map((field) => `details.${field}`)];
  for (const key of keys) {
    for (const language of SUPPORTED_LANGUAGES) {
      const text = translate(language, `feedback.${key}`);
      assert.ok(!text.startsWith('feedback.'), `${language} ${key}`);
      // A missing text shows up in English. None is the same.
      if (language !== 'en') assert.notEqual(text, translate('en', `feedback.${key}`), `${language} ${key}`);
    }
  }
});

test('feedback is sent as JSON, and a failure is told apart from success', async (t) => {
  const calls: { url: string; init: RequestInit }[] = [];
  let answer = async () => new Response(null, { status: 204 });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); return answer(); });
  const feedback = { kind: 'bug' as const, text: 'x', email: '', website: '', diagnostics: DIAGNOSTICS };
  assert.equal(await sendFeedback(feedback), true);
  assert.equal(calls[0].url, '/api/feedback');
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), feedback);
  assert.equal(calls[0].init.credentials, 'omit');
  answer = async () => new Response(null, { status: 503 });
  assert.equal(await sendFeedback(feedback), false);
  answer = async () => { throw new TypeError('offline'); };
  assert.equal(await sendFeedback(feedback), false);
});

test('the mail holds the text if a link can carry it', () => {
  const link = (text: string) => new URL(feedbackMailLink({ kind: 'bug', text, diagnostics: DIAGNOSTICS }));
  assert.equal(link('a & b\nc').pathname, 'contact@orangely.xyz');
  const body = link('a & b\nc').searchParams.get('body')!;
  assert.match(body, /^a & b\nc\n/);
  assert.match(body, /390 × 844/);
  // Windows opens no link of more than 2048 characters.
  const long = link('棋'.repeat(1_000));
  assert.ok(long.href.length < 2_048);
  assert.equal(long.searchParams.has('body'), false);
});

test('the screen is described with the window in it', () => {
  assert.equal(describeScreen({ screen: { width: 390, height: 844 }, innerWidth: 390, innerHeight: 664, devicePixelRatio: 3 }), '390 × 844 @3x, window 390 × 664');
});

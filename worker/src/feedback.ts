import {
  DIAGNOSTIC_FIELDS,
  FEEDBACK_KINDS,
  MAX_EMAIL_LENGTH,
  MAX_FEEDBACK_LENGTH,
  type Diagnostics,
  type Feedback,
  type FeedbackKind,
} from '../../shared/feedback';
import { isObjectRecord } from '../../shared/realtimeProtocol';
import { readBrowserPost } from './browserPost';
import type { Env } from './types';

/** The owner's own domain, which has to be set up for sending. */
const NOTIFY_FROM = 'feedback@orangely.xyz';
/** Enough for the longest text in any language with everything that goes along. */
const MAX_FEEDBACK_BYTES = 32_768;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;
// All but tab and line feed, and the marks that reorder text: the owner reads this in a terminal.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const plainText = (text: string) => text.replace(CONTROL_CHARACTERS, '');

function feedbackObject(env: Env) {
  return env.FEEDBACK.get(env.FEEDBACK.idFromName('feedback'));
}

function parseDiagnostics(value: unknown): Diagnostics | null {
  if (!isObjectRecord(value) || DIAGNOSTIC_FIELDS.some((field) => typeof value[field] !== 'string')) {
    return null;
  }
  return Object.fromEntries(DIAGNOSTIC_FIELDS.map((field) => [field, plainText(value[field] as string)])) as Diagnostics;
}

/** Null if something is wrong with it. Takes over only the fields it knows. */
function parseFeedback(value: Record<string, unknown>): Feedback | null {
  const { kind, text, email = '', diagnostics } = value;
  if (!FEEDBACK_KINDS.includes(kind as FeedbackKind) || typeof text !== 'string' || typeof email !== 'string') {
    return null;
  }
  const message = plainText(text).trim();
  const address = email.trim();
  const details = diagnostics === undefined ? undefined : parseDiagnostics(diagnostics);
  if (!message || message.length > MAX_FEEDBACK_LENGTH || details === null
    || (address && (address.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(address) || plainText(address) !== address))) {
    return null;
  }
  return {
    kind: kind as FeedbackKind,
    text: message,
    ...(address && { email: address }),
    ...(details && { diagnostics: details }),
  };
}

/** Tells the owner that there is something to read. The feedback itself stays here, so that it is gone after 180 days. */
async function notifyOwner(env: Env, kind: FeedbackKind): Promise<void> {
  if (!env.EMAIL || !env.FEEDBACK_NOTIFY_TO) {
    return;
  }
  try {
    await env.EMAIL.send({
      from: NOTIFY_FROM,
      to: env.FEEDBACK_NOTIFY_TO,
      subject: `Cloud Chess Room: new feedback (${kind})`,
      text: 'Read it with: npm run feedback',
    });
  } catch (error) {
    // Only the code, such as E_SENDER_NOT_VERIFIED. The message can name the address.
    console.error(JSON.stringify({ event: 'feedback-mail-failed', code: isObjectRecord(error) ? error.code : undefined }));
  }
}

export async function handleFeedback(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const post = await readBrowserPost(request, env, { limiter: env.FEEDBACK_LIMIT, maxBytes: MAX_FEEDBACK_BYTES });
  if ('refusal' in post) {
    return post.refusal;
  }
  if (isObjectRecord(post.body) && post.body.website) {
    // People do not see this field. A bot that fills it in is told that all went well.
    return new Response(null, { status: 204 });
  }
  const feedback = isObjectRecord(post.body) ? parseFeedback(post.body) : null;
  if (!feedback) {
    return Response.json({ error: 'invalid-payload' }, { status: 400 });
  }
  const response = await feedbackObject(env).fetch('https://feedback/', { method: 'POST', body: JSON.stringify(feedback) });
  if (response.ok) {
    ctx.waitUntil(notifyOwner(env, feedback.kind));
  }
  return response;
}

/** Lists the feedback, marks one as handled (POST) or deletes it. */
export async function handleFeedbackAdmin(request: Request, env: Env): Promise<Response> {
  if (request.method === 'GET') {
    return feedbackObject(env).fetch('https://feedback/');
  }
  if (request.method !== 'POST' && request.method !== 'DELETE') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, POST, DELETE' } });
  }
  const body: unknown = await request.json().catch(() => null);
  if (!isObjectRecord(body) || typeof body.id !== 'string') {
    return Response.json({ error: 'invalid-payload' }, { status: 400 });
  }
  return feedbackObject(env).fetch(`https://feedback/${encodeURIComponent(body.id)}`, { method: request.method === 'POST' ? 'PATCH' : 'DELETE' });
}

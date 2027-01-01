import { MAX_COUNTERS_PER_REPORT, errorCounter, isBrowserCounter, type UsageCounter } from '../../shared/usage';
import { clientAddress, readBrowserPost } from './browserPost';
import type { Env } from './types';

const MAX_REPORT_BYTES = 1_024;
/** Search engines run the page too, each time in a fresh browser. */
const CRAWLER_PATTERN = /bot|crawl|spider/i;

export function usageObject(env: Env) {
  return env.USAGE.get(env.USAGE.idFromName('usage'));
}

/** A game or a request goes on whether or not it could be counted. */
async function withoutFailing(count: () => Promise<void>): Promise<void> {
  try {
    await count();
  } catch (error) {
    console.error(JSON.stringify({ event: 'usage-count-failed', error: String(error) }));
  }
}

/** Never fails. */
export function countUsage(env: Env, ...counters: UsageCounter[]): Promise<void> {
  return withoutFailing(async () => {
    const { ok, status } = await usageObject(env).fetch('https://usage/', { method: 'POST', body: JSON.stringify(counters) });
    if (!ok) {
      throw new Error(`Status ${status}`);
    }
  });
}

/** Anyone can make up calls that fail, so only so many of each address count. Never fails. */
export function countFailedAgentCall(request: Request, env: Env, error: string): Promise<void> {
  return withoutFailing(async () => {
    const { success } = await env.USAGE_LIMIT.limit({ key: clientAddress(request) });
    if (success) {
      await countUsage(env, errorCounter('agent-error', error));
    }
  });
}

/** What happens only in the browser. */
export async function handleUsageReport(request: Request, env: Env): Promise<Response> {
  const post = await readBrowserPost(request, env, { limiter: env.USAGE_LIMIT, maxBytes: MAX_REPORT_BYTES });
  if ('refusal' in post) {
    return post.refusal;
  }
  const counters = post.body;
  if (!Array.isArray(counters) || counters.length === 0 || counters.length > MAX_COUNTERS_PER_REPORT || !counters.every(isBrowserCounter)) {
    return Response.json({ error: 'invalid-payload' }, { status: 400 });
  }
  if (!CRAWLER_PATTERN.test(request.headers.get('User-Agent') ?? '')) {
    await countUsage(env, ...counters);
  }
  return new Response(null, { status: 204 });
}

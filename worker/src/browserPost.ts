import { isAllowedOrigin } from './security';
import type { Env } from './types';

/**
 * Reads what one of the site's own pages posts as JSON. Gives back the response
 * that refuses it if it comes from elsewhere, is too large, too frequent or not JSON.
 */
export async function readBrowserPost(
  request: Request,
  env: Env,
  { limiter, maxBytes }: { limiter: RateLimit; maxBytes: number },
): Promise<{ body: unknown } | { refusal: Response }> {
  const refuse = (error: string, status: number) => ({ refusal: Response.json({ error }, { status }) });
  if (request.method !== 'POST') {
    return { refusal: new Response(null, { status: 405, headers: { Allow: 'POST' } }) };
  }
  // Browsers send the origin with every POST, and always the length. Without that the body could be any size.
  if (!request.headers.has('Origin') || !isAllowedOrigin(request, env.ALLOWED_ORIGINS)) {
    return refuse('origin-not-allowed', 403);
  }
  if (!(Number(request.headers.get('Content-Length') ?? NaN) <= maxBytes)) {
    return refuse('payload-too-large', 413);
  }
  if (!(await limiter.limit({ key: clientAddress(request) })).success) {
    return refuse('rate-limited', 429);
  }
  try {
    return { body: JSON.parse(await request.text()) };
  } catch {
    return refuse('invalid-payload', 400);
  }
}

/** Only for rate limits. It is never stored or logged. */
export function clientAddress(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? 'unknown';
}

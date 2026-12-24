import { isObjectRecord } from '../../shared/realtimeProtocol';
import { isAllowedOrigin } from './security';
import type { Env } from './types';

const MAX_REPORT_BYTES = 8_192;
const REQUIRED_FIELDS = ['name', 'message'] as const;
const OPTIONAL_FIELDS = ['stack', 'page', 'build'] as const;

function parseReport(text: string): Record<string, string> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObjectRecord(value) || REQUIRED_FIELDS.some((field) => typeof value[field] !== 'string')) {
    return null;
  }
  const fields = [...REQUIRED_FIELDS, ...OPTIONAL_FIELDS].filter((field) => typeof value[field] === 'string');
  return Object.fromEntries(fields.map((field) => [field, value[field] as string]));
}

/** Writes an error from a visitor's browser to the Worker log. */
export async function handleClientError(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  }
  if (!isAllowedOrigin(request, env.ALLOWED_ORIGINS)) {
    return Response.json({ error: 'origin-not-allowed' }, { status: 403 });
  }
  // Browsers always send the length. Without it the body could be any size.
  if (!(Number(request.headers.get('Content-Length') ?? NaN) <= MAX_REPORT_BYTES)) {
    return Response.json({ error: 'payload-too-large' }, { status: 413 });
  }
  const { success } = await env.CLIENT_ERROR_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' });
  if (!success) {
    return Response.json({ error: 'rate-limited' }, { status: 429 });
  }
  const report = parseReport(await request.text());
  if (!report) {
    return Response.json({ error: 'invalid-payload' }, { status: 400 });
  }
  console.error(JSON.stringify({
    event: 'client-error',
    ...report,
    userAgent: request.headers.get('User-Agent') ?? '',
  }));
  return new Response(null, { status: 204 });
}

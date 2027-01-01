import { isObjectRecord } from '../../shared/realtimeProtocol';
import { errorCounter } from '../../shared/usage';
import { readBrowserPost } from './browserPost';
import type { Env } from './types';
import { countUsage } from './usage';

const MAX_REPORT_BYTES = 8_192;
const REQUIRED_FIELDS = ['name', 'message'] as const;
const OPTIONAL_FIELDS = ['stack', 'page', 'build'] as const;

function parseReport(value: unknown): Record<string, string> | null {
  if (!isObjectRecord(value) || REQUIRED_FIELDS.some((field) => typeof value[field] !== 'string')) {
    return null;
  }
  const fields = [...REQUIRED_FIELDS, ...OPTIONAL_FIELDS].filter((field) => typeof value[field] === 'string');
  return Object.fromEntries(fields.map((field) => [field, value[field] as string]));
}

/** Writes an error from a visitor's browser to the Worker log and counts it. */
export async function handleClientError(request: Request, env: Env): Promise<Response> {
  const post = await readBrowserPost(request, env, { limiter: env.CLIENT_ERROR_LIMIT, maxBytes: MAX_REPORT_BYTES });
  if ('refusal' in post) {
    return post.refusal;
  }
  const report = parseReport(post.body);
  if (!report) {
    return Response.json({ error: 'invalid-payload' }, { status: 400 });
  }
  console.error(JSON.stringify({
    event: 'client-error',
    ...report,
    userAgent: request.headers.get('User-Agent') ?? '',
  }));
  await countUsage(env, errorCounter('client-error', report.name));
  return new Response(null, { status: 204 });
}

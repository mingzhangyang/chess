import { sameSecret } from './AgentSeat';
import { handleFeedbackAdmin } from './feedback';
import { usageObject } from './usage';
import type { Env } from './types';

export const ADMIN_PATH = '/api/admin/';

/** For the site's owner, who has the key. While no key is set, these addresses do not exist. */
export async function handleAdminRequest(request: Request, env: Env): Promise<Response> {
  if (!env.ADMIN_KEY) {
    return Response.json({ error: 'not-found' }, { status: 404 });
  }
  if (!sameSecret(request.headers.get('Authorization') ?? '', `Bearer ${env.ADMIN_KEY}`)) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const url = new URL(request.url);
  if (url.pathname === `${ADMIN_PATH}usage`) {
    return request.method === 'GET'
      ? usageObject(env).fetch(`https://usage/${url.search}`)
      : new Response(null, { status: 405, headers: { Allow: 'GET' } });
  }
  if (url.pathname === `${ADMIN_PATH}feedback`) {
    return handleFeedbackAdmin(request, env);
  }
  return Response.json({ error: 'not-found' }, { status: 404 });
}

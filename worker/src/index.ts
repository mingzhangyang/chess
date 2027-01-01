import type { Env } from './types';
import { MATCH_QUEUE_IDS } from '../../shared/realtimeProtocol';
import { isValidRoomId } from '../../shared/roomId';
import { FeedbackDurableObject } from './FeedbackDurableObject';
import { MatchmakingDurableObject } from './MatchmakingDurableObject';
import { RoomDurableObject } from './RoomDurableObject';
import { UsageDurableObject } from './UsageDurableObject';
import { ADMIN_PATH, handleAdminRequest } from './admin';
import { callAgentRoom } from './agentRoom';
import { MCP_PATH, handleMcpRequest } from './mcp';
import { clientAddress } from './browserPost';
import { handleClientError } from './clientErrors';
import { handleFeedback } from './feedback';
import { lastPathSegment } from './requestPath';
import { declinesTracking, isAllowedOrigin, withSecurityHeaders } from './security';
import { countFailedAgentCall, handleUsageReport } from './usage';
import { sendWeeklyReport } from './weeklyReport';

const EDGE_TTL_LONG_SECONDS = 31_536_000;
const EDGE_TTL_SHORT_SECONDS = 60;
const EDGE_TTL_STATIC_SECONDS = 86_400;
const HASHED_ASSET_PATH_PATTERN = /\/assets\/.+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/;

/** The room or match queue a realtime path leads to. */
function resolveRealtimeTarget(pathname: string, env: Env): { fetch(request: Request): Promise<Response> } | null {
  let id: string;
  try {
    id = lastPathSegment(pathname);
  } catch {
    return null;
  }
  if (MATCH_QUEUE_IDS.has(id)) {
    return env.MATCHMAKER.get(env.MATCHMAKER.idFromName(id));
  }
  return isValidRoomId(id) ? env.ROOMS.get(env.ROOMS.idFromName(id.toUpperCase())) : null;
}

function resolveAssetCacheTtl(pathname: string): number {
  if (HASHED_ASSET_PATH_PATTERN.test(pathname)) {
    return EDGE_TTL_LONG_SECONDS;
  }

  const lastSegment = pathname.split('/').filter(Boolean).at(-1) ?? '';
  const isHtmlRequest = pathname === '/' || pathname.endsWith('.html') || !lastSegment.includes('.');
  if (isHtmlRequest) {
    return EDGE_TTL_SHORT_SECONDS;
  }

  return EDGE_TTL_STATIC_SECONDS;
}

function buildAssetRequestInit(pathname: string): RequestInit & { cf: { cacheEverything: true; cacheTtl: number } } {
  return {
    cf: {
      cacheEverything: true,
      cacheTtl: resolveAssetCacheTtl(pathname),
    },
  };
}

function resolveBrowserCacheControl(pathname: string, contentType: string): string {
  if (contentType.includes('text/html') || pathname === '/' || pathname.endsWith('.html')) {
    return 'no-cache';
  }
  if (HASHED_ASSET_PATH_PATTERN.test(pathname)) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=86400';
}

const app: ExportedHandler<Env> = {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    const isRealtimePath = url.pathname.startsWith('/ws/') || url.pathname.startsWith('/api/ws/');

    if (url.pathname === '/api/health') {
      return withSecurityHeaders(Response.json({ status: 'ok' }), { isSecure: url.protocol === 'https:' });
    }

    if (url.pathname === MCP_PATH) {
      // MCP clients call from servers and send no Origin. A browser page from elsewhere does.
      if (request.headers.has('Origin') && !isAllowedOrigin(request, env.ALLOWED_ORIGINS)) {
        return withSecurityHeaders(Response.json({ error: 'origin-not-allowed' }, { status: 403 }), {
          isSecure: url.protocol === 'https:',
        });
      }
      const response = await handleMcpRequest(request, async (roomId, agentRequest) => {
        // Room IDs in calls can be made up, and each one starts a room object.
        const { success } = await env.AGENT_CALL_LIMIT.limit({ key: clientAddress(request) });
        if (!success) {
          return { error: 'rate-limited' };
        }
        return callAgentRoom(env.ROOMS.get(env.ROOMS.idFromName(roomId)), agentRequest);
      }, (error) => ctx.waitUntil(countFailedAgentCall(request, env, error)));
      return withSecurityHeaders(response, { isSecure: url.protocol === 'https:' });
    }

    if (url.pathname === '/api/client-errors') {
      return withSecurityHeaders(await handleClientError(request, env), { isSecure: url.protocol === 'https:' });
    }

    if (url.pathname === '/api/usage') {
      return withSecurityHeaders(await handleUsageReport(request, env), { isSecure: url.protocol === 'https:' });
    }

    if (url.pathname === '/api/feedback') {
      return withSecurityHeaders(await handleFeedback(request, env, ctx), { isSecure: url.protocol === 'https:' });
    }

    if (url.pathname.startsWith(ADMIN_PATH)) {
      return withSecurityHeaders(await handleAdminRequest(request, env), {
        isSecure: url.protocol === 'https:',
        cacheControl: 'no-store',
      });
    }

    if (isRealtimePath) {
      if (!isAllowedOrigin(request, env.ALLOWED_ORIGINS)) {
        return withSecurityHeaders(Response.json({ error: 'origin-not-allowed' }, { status: 403 }), {
          isSecure: url.protocol === 'https:',
        });
      }

      const target = resolveRealtimeTarget(url.pathname, env);
      if (!target) {
        return withSecurityHeaders(Response.json({ error: 'Invalid room id' }, { status: 400 }), {
          isSecure: url.protocol === 'https:',
        });
      }

      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return withSecurityHeaders(new Response('Expected websocket upgrade', { status: 426 }), {
          isSecure: url.protocol === 'https:',
        });
      }

      const response = await target.fetch(request);
      if (response.status === 101) {
        return response;
      }
      return withSecurityHeaders(response, { isSecure: url.protocol === 'https:' });
    }

    // Pass paths through as they are. The asset server already maps /zh/ to
    // /zh/index.html and redirects the latter back, so rewriting would loop.
    const assetResponse = await env.ASSETS.fetch(request, buildAssetRequestInit(url.pathname));

    const contentType = assetResponse.headers.get('content-type') ?? '';
    return withSecurityHeaders(assetResponse, {
      isHtml: contentType.includes('text/html'),
      allowVisitStatistics: !declinesTracking(request),
      isSecure: url.protocol === 'https:',
      cacheControl: resolveBrowserCacheControl(url.pathname, contentType),
    });
  },

  async scheduled(controller, env) {
    await sendWeeklyReport(env, new Date(controller.scheduledTime));
  },
};

export default app;
export { FeedbackDurableObject, MatchmakingDurableObject, RoomDurableObject, UsageDurableObject };

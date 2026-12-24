import type { Env } from './types';
import { RoomDurableObject } from './RoomDurableObject';
import { handleClientError } from './clientErrors';
import { isAllowedOrigin, withSecurityHeaders } from './security';

const EDGE_TTL_LONG_SECONDS = 31_536_000;
const EDGE_TTL_SHORT_SECONDS = 60;
const EDGE_TTL_STATIC_SECONDS = 86_400;
const HASHED_ASSET_PATH_PATTERN = /\/assets\/.+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/;

function normalizeRoomId(pathname: string): string | null {
  const segments = pathname.split('/').filter(Boolean);
  const rawRoomId = segments[segments.length - 1];
  if (!rawRoomId) {
    return null;
  }

  let roomId: string;
  try {
    roomId = decodeURIComponent(rawRoomId).trim().toUpperCase();
  } catch {
    return null;
  }
  if (!/^[A-Z0-9_-]{10,32}$/.test(roomId)) {
    return null;
  }

  return roomId;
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
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const isRealtimePath = url.pathname.startsWith('/ws/') || url.pathname.startsWith('/api/ws/');

    if (url.pathname === '/api/health') {
      return withSecurityHeaders(Response.json({ status: 'ok' }), { isSecure: url.protocol === 'https:' });
    }

    if (url.pathname === '/api/client-errors') {
      return withSecurityHeaders(await handleClientError(request, env), { isSecure: url.protocol === 'https:' });
    }

    if (isRealtimePath) {
      if (!isAllowedOrigin(request, env.ALLOWED_ORIGINS)) {
        return withSecurityHeaders(Response.json({ error: 'origin-not-allowed' }, { status: 403 }), {
          isSecure: url.protocol === 'https:',
        });
      }

      const roomId = normalizeRoomId(url.pathname);
      if (!roomId) {
        return withSecurityHeaders(Response.json({ error: 'Invalid room id' }, { status: 400 }), {
          isSecure: url.protocol === 'https:',
        });
      }

      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return withSecurityHeaders(new Response('Expected websocket upgrade', { status: 426 }), {
          isSecure: url.protocol === 'https:',
        });
      }

      const id = env.ROOMS.idFromName(roomId);
      const room = env.ROOMS.get(id);
      const roomResponse = await room.fetch(request);
      if (roomResponse.status === 101) {
        return roomResponse;
      }
      return withSecurityHeaders(roomResponse, { isSecure: url.protocol === 'https:' });
    }

    // Pass paths through as they are. The asset server already maps /zh/ to
    // /zh/index.html and redirects the latter back, so rewriting would loop.
    const assetResponse = await env.ASSETS.fetch(request, buildAssetRequestInit(url.pathname));

    const contentType = assetResponse.headers.get('content-type') ?? '';
    return withSecurityHeaders(assetResponse, {
      isHtml: contentType.includes('text/html'),
      isSecure: url.protocol === 'https:',
      cacheControl: resolveBrowserCacheControl(url.pathname, contentType),
    });
  },
};

export default app;
export { RoomDurableObject };

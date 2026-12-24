import { isObjectRecord, type IceServer } from '../../shared/realtimeProtocol';
import type { TurnSecrets } from './types';

/** Longer than any game. Cloudflare allows at most 48 hours. */
const CREDENTIAL_TTL_SECONDS = 12 * 60 * 60;
const REUSE_MS = 10 * 60 * 1_000;
const REQUEST_TIMEOUT_MS = 3_000;

function parseIceServers(value: unknown): IceServer[] {
  if (!isObjectRecord(value) || !Array.isArray(value.iceServers)) {
    throw new Error('unexpected-response');
  }
  return value.iceServers.filter(isObjectRecord).map(({ urls, username, credential }) => ({
    // Browsers block port 53, so trying it only delays the connection.
    urls: [urls].flat().filter((url): url is string => typeof url === 'string' && !/:53(\?|$)/.test(url)),
    ...(typeof username === 'string' && typeof credential === 'string' && { username, credential }),
  })).filter(({ urls }) => urls.length > 0);
}

async function requestIceServers(keyId: string, token: string, fetcher: typeof fetch): Promise<IceServer[]> {
  const response = await fetcher(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );
  if (!response.ok) {
    throw new Error(`status-${response.status}`);
  }
  return parseIceServers(await response.json());
}

/**
 * Returns a function that gets short-lived relay credentials, so the key itself
 * never leaves the Worker. The list is empty when no key is configured or the
 * service fails. The browser then uses its own defaults.
 */
export function createIceServerProvider(
  { TURN_KEY_ID: keyId, TURN_KEY_API_TOKEN: token }: TurnSecrets,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): (now: number) => Promise<IceServer[]> {
  let cached: { servers: Promise<IceServer[]>; until: number } | null = null;

  return async (now) => {
    if (!keyId || !token) {
      return [];
    }
    if (!cached || cached.until <= now) {
      cached = { servers: requestIceServers(keyId, token, fetcher), until: now + REUSE_MS };
    }
    const current = cached;
    try {
      return await current.servers;
    } catch (error) {
      if (cached === current) {
        cached = null;
      }
      console.error(JSON.stringify({ event: 'turn-credentials-failed', error: String(error) }));
      return [];
    }
  };
}

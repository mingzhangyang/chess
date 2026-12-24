const CACHE_VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE_NAME = `cloud-chess-pwa-${CACHE_VERSION}`;
// Filled in by scripts/serviceWorkerPrecache.ts when the app is built.
const BUILD_ASSETS = [];
const APP_SHELL_ASSETS = ['/', '/manifest.webmanifest', '/logo.svg', '/move-self.mp3', '/capture.wav', '/check.wav', '/game-over.wav'];
const IS_LOCALHOST =
  self.location.hostname === 'localhost'
  || self.location.hostname === '127.0.0.1'
  || self.location.hostname === '[::1]';

// Clone before returning the response: once the page starts reading the body, it
// can no longer be cloned. Partial (206) responses cannot be cached.
function cacheResponse(event, key, response) {
  if (response.status !== 200) {
    return;
  }
  const copy = response.clone();
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(key, copy)));
}

if (IS_LOCALHOST) {
  self.addEventListener('install', () => {
    self.skipWaiting();
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.filter((key) => key.startsWith('cloud-chess-pwa-')).map((key) => caches.delete(key))))
        .then(() => self.registration.unregister()),
    );
  });
} else {
  self.addEventListener('install', (event) => {
    event.waitUntil(
      caches
        .open(CACHE_NAME)
        .then((cache) => cache.addAll([...APP_SHELL_ASSETS, ...BUILD_ASSETS]))
        .then(() => self.skipWaiting()),
    );
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
        .then(() => self.clients.claim()),
    );
  });

  self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') {
      return;
    }

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) {
      return;
    }

    if (request.mode === 'navigate') {
      event.respondWith(
        fetch(request)
          .then((response) => {
            // One entry per page: links such as /?room=ID share it.
            cacheResponse(event, url.origin + url.pathname, response);
            return response;
          })
          .catch(async () => {
            const cachedShell = await caches.match(url.origin + url.pathname) || await caches.match('/');
            return cachedShell || Response.error();
          }),
      );
      return;
    }

    const shouldCache =
      request.destination === 'script' ||
      request.destination === 'style' ||
      request.destination === 'worker' ||
      request.destination === 'font' ||
      request.destination === 'audio' ||
      request.destination === 'image' ||
      url.pathname.startsWith('/assets/');

    if (!shouldCache) {
      return;
    }

    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) {
          return cached;
        }

        return fetch(request)
          .then((response) => {
            cacheResponse(event, request, response);
            return response;
          })
          .catch(() => cached || Response.error());
      }),
    );
  });
}

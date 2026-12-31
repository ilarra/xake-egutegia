const CACHE_VERSION = 'xake-v2';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const SHELL_URLS = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png'];

const OFFLINE_HTML = `<!doctype html>
<html lang="eu">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#082D20" />
    <title>xake.app — Konexiorik gabe / Sin conexión</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1.5rem;
        background: #082D20;
        color: #f7faf8;
        font-family: system-ui, -apple-system, sans-serif;
        text-align: center;
      }
      main {
        max-width: 26rem;
        padding: 2rem;
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 12px;
        background: rgba(5, 32, 22, 0.72);
      }
      h1 {
        margin: 0 0 0.75rem;
        font-size: 1.35rem;
      }
      p {
        margin: 0 0 1.25rem;
        color: #bed7ca;
        line-height: 1.5;
      }
      button {
        padding: 0.65rem 1.25rem;
        border: 0;
        border-radius: 8px;
        background: #d47710;
        color: #170e02;
        font: inherit;
        font-weight: 600;
        cursor: pointer;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Konexiorik gabe / Sin conexión</h1>
      <p>Ezin izan da orria kargatu. Egiaztatu internet konexioa eta saiatu berriro.<br />No se pudo cargar la página. Comprueba tu conexión y vuelve a intentarlo.</p>
      <button type="button" onclick="window.location.reload()">Berriro saiatu / Reintentar</button>
    </main>
  </body>
</html>`;

const PRIVATE_QUERY_PARAMS = [
  'token',
  'alert_token',
  'alert_confirmed',
  'alert_unsubscribed',
  'alert_expired',
  'alert_error',
  'push_event',
];

function shouldBypass(request, url) {
  if (request.method !== 'GET') return true;
  if (request.headers.has('range')) return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname === '/sw.js') return true;
  if (url.pathname.startsWith('/.well-known/')) return true;
  if (url.pathname === '/healthz') return true;
  if (url.pathname === '/calendar.ics') return true;
  if (url.pathname.startsWith('/api/')) return true;
  if (url.pathname === '/publish' || url.pathname.startsWith('/publish/')) return true;
  if ((url.pathname === '/newsletter' || url.pathname === '/newsletter/') && url.search.length > 0) {
    return true;
  }
  if (url.searchParams.get('from') === 'push') return true;
  return PRIVATE_QUERY_PARAMS.some((param) => url.searchParams.has(param));
}

function isCacheableBasicResponse(response) {
  return Boolean(response && response.ok && response.type === 'basic');
}

async function cachePut(cacheName, request, response) {
  const cache = await caches.open(cacheName);
  await cache.put(request, response);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== RUNTIME_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (shouldBypass(request, url)) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableBasicResponse(response)) {
            const copy = response.clone();
            event.waitUntil(cachePut(RUNTIME_CACHE, request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cachedExact = await caches.match(request);
          if (cachedExact) return cachedExact;
          const cachedPath = await caches.match(url.pathname);
          if (cachedPath) return cachedPath;
          const cachedHome = await caches.match('/');
          if (cachedHome) return cachedHome;
          return new Response(OFFLINE_HTML, {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }),
    );
    return;
  }

  if (url.pathname.startsWith('/_astro/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            event.waitUntil(cachePut(RUNTIME_CACHE, request, copy));
          }
          return response;
        });
      }),
    );
    return;
  }

  if (
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/tournaments.json' ||
    url.pathname === '/tournaments-extended.json'
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableBasicResponse(response)) {
            const copy = response.clone();
            event.waitUntil(cachePut(RUNTIME_CACHE, request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || Response.error())),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            event.waitUntil(cachePut(RUNTIME_CACHE, request, copy));
          }
          return response;
        })
        .catch(() => cached || Response.error());

      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return networkFetch;
    }),
  );
});

function resolveSafeNotificationUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return '/';
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/';
  }
  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.origin !== self.location.origin) return '/';
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return '/';
  }
}

self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      const parsed = event.data.json();
      data = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      const text = typeof event.data.text === 'function' ? event.data.text() : '';
      data = { body: text };
    }
  }
  const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : 'xake.app';
  const body = typeof data.body === 'string' ? data.body : '';
  const tag = typeof data.tag === 'string' && data.tag.trim() ? data.tag.trim() : 'xake-live';
  const url = resolveSafeNotificationUrl(data.url);

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag,
      renotify: true,
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = resolveSafeNotificationUrl(
    event.notification.data && event.notification.data.url,
  );
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          let clientOrigin = '';
          try {
            clientOrigin = new URL(client.url).origin;
          } catch {
            continue;
          }
          if (clientOrigin === self.location.origin) {
            const navigatePromise =
              typeof client.navigate === 'function'
                ? client.navigate(targetUrl).catch(() => client)
                : Promise.resolve(client);
            return navigatePromise.then((navigated) => {
              if (navigated && typeof navigated.focus === 'function') {
                return navigated.focus();
              }
              if (typeof client.focus === 'function') {
                return client.focus();
              }
              return undefined;
            });
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      }),
  );
});

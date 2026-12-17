const crypto = require('crypto');
const { cssChunks, jsChunks } = require('./assetPipeline');
const { fontFileUrls } = require('./fonts');

const APP_NAME = 'چویل';
const APP_FULL_NAME = 'چویل | فروشگاه اینترنتی عطر و ادکلن';
const APP_DESCRIPTION = 'خرید آنلاین عطر و ادکلن اورجینال با قیمت روز، ضمانت اصالت کالا و ارسال به سراسر ایران.';
// Matches --cv-brand / the light page ground in the current palette.
const THEME_COLOR = '#0a8062';
const BACKGROUND_COLOR = '#f8fcfa';
const OFFLINE_URL = '/offline';

const ICONS = [
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-256.png', sizes: '256x256', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-384.png', sizes: '384x384', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
];

function webManifest() {
  return {
    id: '/',
    name: APP_FULL_NAME,
    short_name: APP_NAME,
    description: APP_DESCRIPTION,
    lang: 'fa',
    dir: 'rtl',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: BACKGROUND_COLOR,
    theme_color: THEME_COLOR,
    categories: ['shopping', 'lifestyle'],
    icons: ICONS,
    shortcuts: [
      { name: 'محصولات', short_name: 'محصولات', url: '/products', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'سبد خرید', short_name: 'سبد خرید', url: '/cart', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'حساب کاربری', short_name: 'حساب من', url: '/user-panel', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] }
    ]
  };
}

/**
 * The retry button's behaviour, as a real script rather than an onclick.
 *
 * It used to be `<button onclick="location.reload()">`, which never ran: the
 * site's CSP is built with helmet's defaults, and those send
 * `script-src-attr 'none'` -- every inline event-handler attribute on the
 * origin is refused. The button was inert from the moment that CSP landed, with
 * nothing in the console to connect the two, because a blocked attribute
 * handler is silently dropped.
 *
 * So the handler lives in a real <script> block, allowed by a sha256 hash in
 * this page's own CSP (see the /offline route). A hash rather than a nonce
 * because this page is precached by the service worker and replayed from the
 * cache long after the response that carried it: a nonce minted per request
 * would be stale on every replay, while the hash of the script is the same
 * forever.
 *
 * Reloading blindly was also not enough. `location.reload()` on a still-dead
 * connection re-runs the failed navigation and lands back here, which looks
 * exactly like the button doing nothing at all. So it probes first, and says
 * what it found:
 *
 *   - A HEAD request is used deliberately. The service worker's fetch handler
 *     returns early for anything that is not a GET, so a HEAD goes straight to
 *     the network and cannot be answered out of the cache -- which is the whole
 *     point of a connectivity check.
 *   - `location.href` is still the page the visitor actually asked for (the
 *     worker answered that navigation with this document), so a successful
 *     reload takes them where they were going, not to /offline.
 *   - The browser's own `online` event recovers the page without a tap.
 */
const OFFLINE_RETRY_SCRIPT = `(function () {
  var button = document.getElementById('offlineRetry');
  var status = document.getElementById('offlineStatus');
  if (!button) return;
  var busy = false;

  function say(text, tone) {
    if (!status) return;
    status.textContent = text || '';
    status.className = tone ? 'status ' + tone : 'status';
  }

  function recover() {
    say('اتصال برقرار شد؛ در حال بازگشت…', 'ok');
    location.reload();
  }

  async function retry() {
    if (busy) return;
    busy = true;
    button.disabled = true;
    say('در حال بررسی اتصال…');
    try {
      await fetch(location.href, { method: 'HEAD', cache: 'no-store' });
      recover();
      return;
    } catch (error) {
      say('هنوز اتصالی برقرار نیست. اینترنت خود را بررسی کنید و دوباره بزنید.', 'warn');
    }
    busy = false;
    button.disabled = false;
  }

  button.addEventListener('click', retry);
  window.addEventListener('online', recover);
  if (navigator.onLine === false) {
    say('دستگاه شما آفلاین است.', 'warn');
  }
})();`;

/** The CSP source expression that lets exactly the script above run. */
function offlineScriptHash() {
  return `'sha256-${crypto.createHash('sha256').update(OFFLINE_RETRY_SCRIPT, 'utf8').digest('base64')}'`;
}

/**
 * This page's own Content-Security-Policy.
 *
 * Set on the route so it replaces the site-wide header for this document only.
 * It is stricter than the site's, not looser: no connect-src beyond self, no
 * styles from anywhere, and inline handler attributes still refused.
 */
function offlineContentSecurityPolicy() {
  return [
    "default-src 'self'",
    `script-src ${offlineScriptHash()}`,
    "script-src-attr 'none'",
    "style-src 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "font-src 'self'",
    "base-uri 'self'",
    "form-action 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'"
  ].join('; ');
}

function offlinePage() {
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="${THEME_COLOR}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<title>اتصال اینترنت برقرار نیست | چویل</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: calc(24px + env(safe-area-inset-top)) 20px calc(24px + env(safe-area-inset-bottom));
    background: linear-gradient(180deg, #fdfefe, #f8fcfa);
    color: #1d3129;
    font-family: Vazirmatn, 'IRANSans', Tahoma, system-ui, sans-serif;
  }
  .box { width: min(420px, 100%); text-align: center; }
  .mark { width: 74px; height: 74px; margin: 0 auto 18px; display: block; }
  h1 { margin: 0 0 10px; font-size: 1.4rem; letter-spacing: -.02em; }
  p { margin: 0 0 22px; color: #64736c; font-size: .92rem; line-height: 2; }
  button {
    min-height: 48px;
    padding: 12px 26px;
    border: 0;
    border-radius: 14px;
    background: ${THEME_COLOR};
    color: #fff;
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }
  button:hover { filter: brightness(1.05); }
  button:disabled { opacity: .6; cursor: progress; }
  .status { min-height: 1.6em; margin: 14px 0 0; font-size: .86rem; line-height: 1.8; }
  .status.warn { color: #b3261e; }
  .status.ok { color: ${THEME_COLOR}; font-weight: 700; }
</style>
</head>
<body>
  <div class="box">
    <img class="mark" src="/icons/icon-192.png" alt="چویل" width="74" height="74">
    <h1>اتصال اینترنت برقرار نیست</h1>
    <p>برای دیدن محصولات و ثبت سفارش، اتصال خود را بررسی کنید و دوباره تلاش کنید.</p>
    <button id="offlineRetry" type="button">تلاش دوباره</button>
    <p id="offlineStatus" class="status" role="status" aria-live="polite"></p>
  </div>
  <script>${OFFLINE_RETRY_SCRIPT}</script>
</body>
</html>`;
}

// Paths whose responses must never reach the cache. These are authenticated,
// session-scoped, or payment related.
const NEVER_CACHE = [
  '/api/auth', '/api/me', '/api/panel', '/api/admin', '/api/cart', '/api/checkout',
  '/api/orders', '/api/wallet', '/api/payment', '/payment', '/api/notifications',
  '/api/newsletter', '/api/contact', '/api/security', '/api/mfa', '/api/events'
];

// Only these navigations are stored for offline launch. Both render identically
// for every visitor - all per-user state arrives later over /api.
const CACHEABLE_NAVIGATIONS = ['/', '/products'];

function serviceWorkerSource(version = 'local') {
  const safeVersion = String(version).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80) || 'local';
  const precache = [
    OFFLINE_URL,
    '/favicon.svg',
    ...ICONS.map((icon) => icon.src),
    '/icons/apple-touch-icon.png',
    // Content-hashed font files: immutable, so they are safe to hold forever.
    ...fontFileUrls(),
    ...cssChunks.map((file) => `/assets/css/${file}?v=${encodeURIComponent(safeVersion)}`),
    ...jsChunks.map((file) => `/assets/js/${file}?v=${encodeURIComponent(safeVersion)}`)
  ];

  return `/* Chavill service worker - version ${safeVersion} */
const VERSION = ${JSON.stringify(safeVersion)};
const SHELL_CACHE = 'chavill-shell-' + VERSION;
const ASSET_CACHE = 'chavill-assets-' + VERSION;
const OFFLINE_URL = ${JSON.stringify(OFFLINE_URL)};
const PRECACHE = ${JSON.stringify(precache)};
const NEVER_CACHE = ${JSON.stringify(NEVER_CACHE)};
const CACHEABLE_NAVIGATIONS = ${JSON.stringify(CACHEABLE_NAVIGATIONS)};

function isNeverCached(pathname) {
  return NEVER_CACHE.some((prefix) => pathname === prefix || pathname.startsWith(prefix + '/') || pathname.startsWith(prefix + '?'));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // Two things were wrong here. A 'reload' cache mode forced a second network
    // fetch of assets the page was downloading at that very moment, doubling
    // the bytes on a first visit; the default now reuses the HTTP cache. And
    // firing them all at once saturated the connection while the page was
    // still trying to paint, so they run in small batches instead.
    const queue = PRECACHE.slice();
    const BATCH = 4;
    while (queue.length) {
      const batch = queue.splice(0, BATCH);
      // Individually caught, so one missing entry cannot fail the whole install.
      await Promise.all(batch.map((url) => cache.add(url).catch(() => {})));
    }
    // The visitor is never asked to approve an update, so this worker does not
    // sit in the waiting state -- it takes over as soon as its precache is
    // ready. The page it takes over decides for itself whether to refresh (see
    // scheduleSeamlessRefresh), which is what keeps a mid-task visitor safe.
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('chavill-') && key !== SHELL_CACHE && key !== ASSET_CACHE)
      .map((key) => caches.delete(key)));
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable().catch(() => {});
    await self.clients.claim();
    // Tell the pages that just changed hands which version they are now on, so
    // each can refresh at most once for this update instead of looping.
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) client.postMessage({ type: 'CHAVILL_ACTIVATED', version: VERSION });
  })());
});

self.addEventListener('message', (event) => {
  // Kept so a page can ask which version is serving it; the old SKIP_WAITING
  // message is gone along with the prompt that used to send it.
  if (event.data && event.data.type === 'CHAVILL_VERSION' && event.source) {
    event.source.postMessage({ type: 'CHAVILL_ACTIVATED', version: VERSION });
  }
});

function offlineResponse(message) {
  return new Response(message || 'offline', {
    status: 503,
    statusText: 'Offline',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

/**
 * Serve from cache, refresh in the background. Every path resolves to a real
 * Response: the previous version could resolve to null when the network fetch
 * rejected, which surfaced as "Failed to convert value to 'Response'".
 */
async function staleWhileRevalidate(event, request, cacheName) {
  let cache = null;
  try {
    cache = await caches.open(cacheName);
  } catch (error) {
    cache = null;
  }

  let cached = null;
  if (cache) {
    try {
      cached = await cache.match(request);
    } catch (error) {
      cached = null;
    }
  }

  // Errors are absorbed here, so this promise never rejects.
  const revalidate = (async () => {
    try {
      const response = await fetch(request);
      if (cache && response && response.ok && response.type === 'basic') {
        try {
          await cache.put(request, response.clone());
        } catch (error) { /* quota or an uncacheable request */ }
      }
      return response;
    } catch (error) {
      return null;
    }
  })();

  if (cached) {
    if (event && typeof event.waitUntil === 'function') event.waitUntil(revalidate);
    return cached;
  }

  const fresh = await revalidate;
  return fresh || offlineResponse();
}

async function handleNavigation(event) {
  const request = event.request;
  const url = new URL(request.url);
  try {
    const preload = event.preloadResponse ? await event.preloadResponse : null;
    const response = preload || await fetch(request);
    if (response && response.ok && response.headers.get('X-Chavill-Maintenance') !== '1' && CACHEABLE_NAVIGATIONS.includes(url.pathname)) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put(url.pathname, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    try {
      const cache = await caches.open(SHELL_CACHE);
      const cached = await cache.match(url.pathname);
      if (cached) return cached;
      const offline = await cache.match(OFFLINE_URL);
      if (offline) return offline;
    } catch (cacheError) { /* fall through to the plain offline response */ }
    return offlineResponse();
  }
}

function isCacheableAsset(pathname) {
  if (pathname.startsWith('/assets/') || pathname.startsWith('/icons/') || pathname.startsWith('/fonts/')) return true;
  if (pathname === '/favicon.svg' || pathname === '/img-placeholder.svg') return true;
  return /\\.(?:png|jpg|jpeg|webp|gif|svg|woff2?)$/i.test(pathname);
}

/* --------------------------------------------------------------------------
   Push

   A push arrives whether or not the site is open -- that is the whole point of
   it over the in-app bell. When a window IS open and already showing the page
   the notification points at, the banner is skipped: the person is looking
   right at the thing being announced.
   -------------------------------------------------------------------------- */
self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
    const title = String(data.title || 'چویل');
    const url = String(data.url || '/user-panel#notifications');

    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const alreadyLooking = windows.some((client) => client.focused && client.url.includes(url.split('#')[0]));
    if (alreadyLooking) return;

    await self.registration.showNotification(title, {
      body: String(data.body || ''),
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      lang: 'fa',
      dir: 'rtl',
      // Same tag replaces an earlier banner about the same thing rather than
      // stacking a second one for the same order.
      tag: String(data.tag || 'chavill'),
      renotify: true,
      data: { url }
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = String(event.notification.data?.url || '/user-panel#notifications');
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Reuse a tab that is already on the site instead of opening another one.
    for (const client of windows) {
      if (client.url.includes(self.location.origin)) {
        await client.focus();
        if ('navigate' in client) await client.navigate(url).catch(() => {});
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (error) {
    return; // not a URL we can reason about; leave it to the network
  }

  // Cross-origin requests are never intercepted. The worker has no business
  // caching them, and fetching them here is subject to the page's connect-src,
  // which previously turned third-party font requests into CSP violations and
  // rejected promises inside this worker.
  if (url.origin !== self.location.origin) return;

  // Authenticated, session-scoped and payment traffic: straight to the network,
  // never written to any cache.
  if (isNeverCached(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(event));
    return;
  }

  if (url.pathname.startsWith('/api/')) return; // network only

  if (isCacheableAsset(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event, request, ASSET_CACHE));
  }
});
`;
}

module.exports = {
  webManifest, offlinePage, offlineContentSecurityPolicy, offlineScriptHash,
  serviceWorkerSource, THEME_COLOR, BACKGROUND_COLOR, OFFLINE_URL
};

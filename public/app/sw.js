// Service worker for the owner app (scope /app/).
// - Precaches the app shell so the app opens instantly.
// - NEVER caches /api/ responses: no client data is stored on the phone, nothing goes stale.
// - Shell files are served from cache and refreshed in the background, so changes arrive on the
//   next open. Bump VERSION when you change the shell to drop the old cache in one go.
const VERSION = 'v8';
const CACHE = 'owner-app-' + VERSION;
const SHELL = [
  '/app/',
  '/app/app.css',
  '/app/app.js',
  '/app/offline', // = offline.html (Workers assets serve .html files at the extensionless URL)
  '/app/manifest.webmanifest',
  '/app/icons/icon-192.png',
  '/app/icons/icon-512.png',
  '/app/icons/maskable-512.png',
  '/app/icons/apple-touch-icon.png',
  '/common.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('owner-app-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Cache key for a request we're allowed to cache, or null.
function shellKey(url) {
  if (url.pathname === '/app/index.html') return '/app/';
  return SHELL.includes(url.pathname) ? url.pathname : null;
}

async function fromCacheThenRefresh(event, key) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(key);
  const refresh = fetch(event.request).then((res) => {
    if (res.ok && res.type === 'basic' && !res.redirected) cache.put(key, res.clone());
    return res;
  });
  if (cached) {
    event.waitUntil(refresh.catch(() => {}));
    return cached;
  }
  try { return await refresh; } catch (err) {
    if (event.request.mode === 'navigate') return (await cache.match('/app/offline')) || Response.error();
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // never touch API traffic: straight to the network

  const key = shellKey(url);
  if (key) { event.respondWith(fromCacheThenRefresh(event, key)); return; }

  // Any other page navigation inside the app: network, offline screen if that fails.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(async () => (await caches.match('/app/offline')) || Response.error()));
  }
});

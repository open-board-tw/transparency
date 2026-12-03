// Yellow Card Ledger Service Worker (v25.0)
// Network-first for live data endpoints; cache-first with background refresh for static shell.
const CACHE_NAME = 'yc-ledger-v25-0';
const STATIC_ASSETS = [
  './',
  './index.html',
  './tools.html',
  './styles.css',
  './manifest.json',
  './icon.svg',
  './parking/',
  './parking/parking.css',
  './parking/parking.js',
  './parking/data/villages.geojson',
  './parking/data/public.json'
];

function isLiveDataRequest(pathname) {
  return (
    pathname.endsWith('/public_ledger.json') ||
    pathname.endsWith('/public_ledger.ndjson') ||
    pathname.endsWith('/parking/data/public.json') ||
    pathname.endsWith('/api/summary.json') ||
    pathname.includes('/api/cases/') ||
    pathname.endsWith('/snapshots/index.json') ||
    pathname.endsWith('/feed.xml')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('yc-ledger-') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first for live public data endpoints so updates appear immediately when online
  if (isLiveDataRequest(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Cache-first with background refresh for static shell
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});

const CACHE_NAME = 'vih-indholdsplan-cache-v67';
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.svg',
  './icons/icon-512.svg',
  './songbooks/catalog.json',
  './songbooks/hsb-19.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Ignorér Vite dev-server HMR-trafik
  if (
    url.pathname.startsWith('/@vite') ||
    url.pathname.startsWith('/@fs') ||
    url.pathname.startsWith('/node_modules/.vite') ||
    (url.search.includes('import') && url.search.includes('t='))
  ) {
    return;
  }

  // 1) Vite produktions-chunks (/assets/*-[hash].js & .css) er indholds-hashede -> Cache-First!
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // 2) HTML-navigation (/ eller /index.html): Altid frisk Network-First så nye deployments træder i kraft straks!
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('/index.html')) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const fallback =
            (await caches.match('./index.html')) ||
            (await caches.match('/index.html')) ||
            (await caches.match('./'));
          return (
            fallback ||
            new Response('Offline — appen er ikke cachet endnu.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            })
          );
        })
    );
    return;
  }

  // 3) Statiske JSON/ikoner/manifest (fx højskolesangbogen): Stale-While-Revalidate
  //    Svarer øjeblikkeligt fra cache og opdaterer lydløst i baggrunden ved rettelser!
  const isStaleWhileRevalidateAsset =
    url.pathname.includes('/songbooks/') ||
    url.pathname.includes('/seeds/') ||
    url.pathname.includes('/archive/') ||
    url.pathname.includes('/icons/') ||
    url.pathname.endsWith('manifest.webmanifest');

  if (isStaleWhileRevalidateAsset) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((res) => {
            if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
            return res;
          })
          .catch(() => null);
        if (cached) return cached;
        const netRes = await networkPromise;
        return (
          netRes ||
          new Response('Offline — ressourcen er ikke i cache endnu.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          })
        );
      })
    );
    return;
  }

  // 4) Øvrige lokale ressourcer (fx dev-moduler): Network-First med offline fallback
  event.respondWith(
    fetch(req, url.pathname.startsWith('/src/') ? { cache: 'no-cache' } : undefined)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: url.pathname.startsWith('/src/') });
        if (cached) return cached;
        return new Response('Offline — ressourcen er ikke i cache endnu.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })
  );
});

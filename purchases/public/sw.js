// The versioned shell works offline. Authenticated API responses and writes are
// never cached here: user-scoped records and the outbox live in IndexedDB.
const CACHE = 'rebu-compras-shell-v1';
const IMAGES = 'rebu-compras-source-images-v1';
const ASSETS = ['./', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (event) => event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS))));
self.addEventListener('activate', (event) => event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('rebu-compras-shell-') && key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('authorization')) return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin === scope.origin && url.pathname.startsWith(scope.pathname)) {
    if (request.mode === 'navigate') {
      event.respondWith(fetch(request).catch(() => caches.open(CACHE).then((cache) => cache.match('./'))));
    } else if (/\/assets\/|\/icon-[^/]+\.png$|\/manifest\.webmanifest$/.test(url.pathname)) {
      // Hashed app assets are identical for every visitor. Ignore infrastructure
      // Vary headers (notably Origin), otherwise module requests can miss an
      // asset precached without that header and fail on an offline reload.
      event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(request, { ignoreVary: true })) || fetch(request)));
    }
  } else if (request.destination === 'image' && /(^|\.)cotilloncasaalberto\.com\.ar$/.test(url.hostname)) {
    event.respondWith(caches.open(IMAGES).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok || response.type === 'opaque') {
        await cache.put(request, response.clone());
        const keys = await cache.keys();
        if (keys.length > 1200) await cache.delete(keys[0]);
      }
      return response;
    }));
  }
});

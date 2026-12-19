// Service worker: приложение работает без интернета.
// При выходе новой версии поменяйте VERSION — старый кэш удалится.
const VERSION = 'nitkografiya-v22';
const FILES = [
  './', 'index.html', 'manifest.webmanifest',
  'css/style.css',
  'js/app.js', 'js/geometry.js', 'js/stencil.js', 'js/pdf.js', 'js/worker.js', 'js/spec.js', 'js/store.js', 'js/tips.js', 'js/compose.js', 'js/segment.js', 'js/calc.wasm', 'example/example.json', 'example/thumb.jpg',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Сначала кэш (быстро и офлайн), в фоне обновляем копию.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      const fresh = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || fresh;
    })
  );
});

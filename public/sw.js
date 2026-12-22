// Lamha works with no connection: everything it needs is stored on first visit.
// The build replaces the two values below with the real file list and its hash.
const VERSION = '__VERSION__';
const FILES = ['__FILES__'];
const CACHE = `lamha-${VERSION}`;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      // The previous version stays one round longer: a page opened before the
      // update may still ask for one of its files.
      const mine = (await caches.keys()).filter((k) => k.startsWith('lamha-') && k !== CACHE);
      await Promise.all(mine.slice(0, -1).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

const slow = (ms) => new Promise((_, no) => setTimeout(no, ms));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // The page itself comes from the network when there is one, so updates show at once.
  if (e.request.mode === 'navigate')
    e.respondWith(
      Promise.race([fetch(e.request, { cache: 'no-cache' }), slow(4000)])
        .then((r) => (r.ok ? r : Promise.reject()))
        .catch(async () => (await caches.open(CACHE)).match('./').then((r) => r ?? fetch(e.request))),
    );
  else e.respondWith(caches.match(e.request, { ignoreSearch: true, ignoreVary: true }).then((r) => r ?? fetch(e.request)));
});

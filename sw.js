/* Service Worker SCMP — cache aset agar aplikasi warga & konsol agen bisa dibuka offline */
const CACHE = 'scmp-v4';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './shared/store.js',
  './shared/ai.js',
  './shared/firebase-config.js',
  './manifest.json',
  './icons/icon.svg',
  './admin/',
  './admin/index.html',
  './admin/admin.css',
  './admin/admin.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-first untuk aset origin sendiri — perubahan file langsung terpakai;
// cache hanya dipakai saat offline.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
        return res;
      })
      .catch(() =>
        caches.match(e.request).then((cached) => cached || caches.match('./index.html'))
      )
  );
});

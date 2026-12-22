// Keeps the reader itself on the phone, so it opens with no reception. Books are not here; they are in the page's own storage.
const V = 'fbee73c85d', FILES = ['./', 'local.js', 'align.js', 'model.json', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k !== V).map(k => caches.delete(k)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  if (e.request.method === 'GET' && new URL(e.request.url).origin === location.origin) e.respondWith(caches.match(e.request, { ignoreSearch: true, cacheName: V }).then(r => r || fetch(e.request)));
});

// Keeps the reader itself on the phone, so it opens with no reception. Books are not here; they are in the page's own storage.
const V = '7ad05e9b41', FILES = ['./', 'look.js', 'local.js', 'pdf.js', 'zip.js', 'word.js', 'epub.js', 'ink.js', 'chapters.js', 'study.js', 'sync.js', 'chat.js', 'pdf/pdf.min.js', 'pdf/worker.js', 'pdf/older.js', 'pdf/pdf.worker.min.js', 'pdf/openjpeg.wasm', 'pdf/jbig2.wasm', 'pdf/qcms_bg.wasm', 'align.js', 'model.json', 'manifest.webmanifest', 'fonts/david-libre-hebrew-400-normal.woff2', 'fonts/david-libre-hebrew-700-normal.woff2', 'fonts/david-libre-latin-400-normal.woff2', 'fonts/david-libre-latin-700-normal.woff2', 'fonts/heebo-hebrew-wght-normal.woff2', 'fonts/heebo-latin-wght-normal.woff2', 'icon-180.png', 'icon-512.png'];
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k !== V).map(k => caches.delete(k)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  if (e.request.method === 'GET' && new URL(e.request.url).origin === location.origin) e.respondWith(caches.match(e.request, { ignoreSearch: true, cacheName: V }).then(r => r || fetch(e.request)));
});

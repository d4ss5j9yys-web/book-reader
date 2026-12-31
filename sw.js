// Keeps the reader itself on the phone, so it opens with no reception. Books are not here; they are in the page's own storage.
// V changes with every version. S changes only when one of the large files does, so that a version is a small download.
const V = 'a41c7be630', FILES = ['./', 'look.js', 'local.js', 'pdf.js', 'zip.js', 'word.js', 'epub.js', 'ink.js', 'chapters.js', 'study.js', 'sync.js', 'chat.js', 'align.js', 'manifest.webmanifest'];
const S = 'still-1', STILL = ['pdf/pdf.min.js', 'pdf/worker.js', 'pdf/older.js', 'pdf/pdf.worker.min.js', 'pdf/openjpeg.wasm', 'pdf/jbig2.wasm', 'pdf/qcms_bg.wasm', 'model.json', 'fonts/david-libre-hebrew-400-normal.woff2', 'fonts/david-libre-hebrew-700-normal.woff2', 'fonts/david-libre-latin-400-normal.woff2', 'fonts/david-libre-latin-700-normal.woff2', 'fonts/heebo-hebrew-wght-normal.woff2', 'fonts/heebo-latin-wght-normal.woff2', 'icon-180.png', 'icon-512.png'];
// The version in the address passes over copies that a server on the way still holds.
const fetchInto = async (name, files) => (await caches.open(name)).addAll(files.map(f => new Request(`${f}?v=${name}`, { cache: 'reload' })));
addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(S), have = await Promise.all(STILL.map(f => c.match(f, { ignoreSearch: true })));
  await Promise.all([fetchInto(V, FILES), fetchInto(S, STILL.filter((f, i) => !have[i]))]);
  await skipWaiting();
})()));
addEventListener('activate', e => e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k !== V && k !== S).map(k => caches.delete(k)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const from = n => caches.match(e.request, { ignoreSearch: true, cacheName: n });
  e.respondWith(from(V).then(r => r || from(S)).then(r => r || fetch(e.request)));
});

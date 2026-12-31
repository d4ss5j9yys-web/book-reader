// Private storage for one reader's devices. Everything arrives encrypted; this code never sees a book, a note or a key.
// One "main" object keeps the list of items and the small documents' versions; the contents lie in four "data" objects, each up to 1 GB on the free plan.
import { DurableObject } from 'cloudflare:workers';

const PIECE = 1 << 20, MOST = 40e6, NAME = /^[bfp][\w-]{0,150}$/;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, x-base', 'access-control-allow-methods': 'GET, PUT, POST, DELETE', 'access-control-max-age': '86400', 'cache-control': 'no-store' };
const json = (v, status = 200) => Response.json(v, { status, headers: CORS });

export class Shelf extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS items (name TEXT PRIMARY KEY, seq INTEGER NOT NULL, store TEXT, size INTEGER NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS by_seq ON items (seq)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS pieces (id TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (id, n)) WITHOUT ROWID');
  }
  get(k) { return this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray()[0]?.v; }
  set(k, v) { this.sql.exec('INSERT OR REPLACE INTO meta VALUES (?, ?)', k, String(v)); }

  // ---------- main ----------
  // The first device to come locks the storage with its token; from then on only that token opens it.
  enter(hash, claim) {
    const mine = this.get('hash');
    if (!mine && claim) { this.set('hash', hash); this.set('era', crypto.randomUUID()); this.set('seq', 0); return 'ok'; }
    return !mine ? 'empty' : mine === hash ? 'ok' : 'no';
  }
  list(since) {
    const items = this.sql.exec('SELECT name, seq, store IS NULL AS gone FROM items WHERE seq > ? ORDER BY seq LIMIT 5000', since).toArray();
    return { era: this.get('era'), seq: items.length === 5000 ? items.at(-1).seq : +this.get('seq'), more: items.length === 5000, items: items.map(i => [i.name, i.seq, i.gone]) };
  }
  where(name) { const i = this.sql.exec('SELECT seq, store FROM items WHERE name = ?', name).toArray()[0]; return i?.store ? i : null; }
  // Accepted only from a device that saw the last version, so that no change is lost.
  commit(name, base, store, size) {
    const old = this.sql.exec('SELECT seq, store FROM items WHERE name = ?', name).toArray()[0];
    if ((old?.store ? old.seq : 0) !== base) return { clash: true };
    const seq = +this.get('seq') + 1;
    this.set('seq', seq);
    this.sql.exec('INSERT OR REPLACE INTO items VALUES (?, ?, ?, ?)', name, seq, store, size);
    return { seq, old: old?.store };
  }
  clear(prefix) {
    const l = this.sql.exec('SELECT name, store FROM items WHERE substr(name, 1, ?) = ? AND store IS NOT NULL', prefix.length, prefix).toArray();
    if (l.length) { const seq = +this.get('seq') + 1; this.set('seq', seq); this.sql.exec('UPDATE items SET seq = ?, store = NULL, size = 0 WHERE substr(name, 1, ?) = ?', seq, prefix.length, prefix); }
    return l.map(i => i.store);
  }
  used() { return this.sql.exec('SELECT COALESCE(SUM(size), 0) AS n FROM items').one().n; }

  // ---------- data ----------
  async fetch(req) {
    const id = new URL(req.url).pathname.slice(1);
    if (req.method === 'PUT') {
      const all = new Uint8Array(await req.arrayBuffer());
      if (all.length > MOST) return new Response(null, { status: 413 });
      this.ctx.storage.transactionSync(() => { for (let i = 0; i * PIECE < all.length; i++) this.sql.exec('INSERT INTO pieces VALUES (?, ?, ?)', id, i, all.slice(i * PIECE, (i + 1) * PIECE)); });
      return new Response(String(all.length));
    }
    const l = this.sql.exec('SELECT data FROM pieces WHERE id = ? ORDER BY n', id).toArray();
    return l.length ? new Response(new Blob(l.map(r => r.data)).stream()) : new Response(null, { status: 404 });
  }
  drop(ids) { for (const id of ids) this.sql.exec('DELETE FROM pieces WHERE id = ?', id); }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), [, v, what, name = ''] = url.pathname.split('/');
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (v !== 'v1') return url.pathname === '/' ? page() : json({ error: 'not found' }, 404);
    const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
    if (!/^[\w-]{43}$/.test(token)) return json({ error: 'no' }, 401);
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))].map(b => b.toString(16).padStart(2, '0')).join('');
    const main = env.SHELF.getByName('main'), data = store => env.SHELF.getByName('data-' + store[0]), drop = ids => ctx.waitUntil(Promise.all([...'0123'].map(n => { const l = ids.filter(i => i?.[0] === n); return l.length ? env.SHELF.getByName('data-' + n).drop(l) : null; })));
    try {
      const ok = await main.enter(hash, what === 'claim' && req.method === 'POST');
      if (ok !== 'ok') return json({ error: ok }, ok === 'no' ? 403 : 404);
      if (what === 'claim' || what === 'list') return json(await main.list(+url.searchParams.get('since') || 0));
      if (what === 'used') return json({ bytes: await main.used() });
      if (!NAME.test(name)) return json({ error: 'bad name' }, 400);
      if (what === 'group' && req.method === 'DELETE' && name.length > 20) { drop(await main.clear(name)); return json({}); }
      if (what !== 'item') return json({ error: 'not found' }, 404);
      if (req.method === 'GET') {
        const i = await main.where(name);
        if (!i) return json({ error: 'gone' }, 404);
        const r = await data(i.store).fetch('https://data/' + i.store);
        return r.ok ? new Response(r.body, { headers: { ...CORS, 'content-type': 'application/octet-stream', 'x-seq': String(i.seq), 'access-control-expose-headers': 'x-seq' } }) : json({ error: 'gone' }, 404);
      }
      if (req.method === 'PUT') {
        const store = Math.floor(Math.random() * 4) + crypto.randomUUID(), r = await data(store).fetch(new Request('https://data/' + store, { method: 'PUT', body: req.body }));
        if (!r.ok) return json({ error: 'too big' }, r.status);
        const done = await main.commit(name, +req.headers.get('x-base') || 0, store, +(await r.text()));
        drop([done.clash ? store : done.old]);
        return done.clash ? json({ error: 'clash' }, 409) : json({ seq: done.seq });
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      console.error(e);
      const full = /SQLITE_FULL|storage.*(limit|exceed|full)|disk is full/i.test(e.message), daily = /free tier|daily|exceeded.*limit/i.test(e.message);
      return json({ error: full ? 'full' : daily ? 'daily' : 'failed' }, full ? 507 : daily ? 429 : 500);
    }
  },
};

const page = () => new Response(`<!DOCTYPE html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>סנכרון לקורא הספרים</title>
<style>:root{color-scheme:light dark}body{font:18px/1.6 system-ui,sans-serif;max-width:32em;margin:12vh auto;padding:0 24px}button{font:inherit;padding:12px 24px;border:0;border-radius:16px;background:#3f6b4a;color:#fff}code{direction:ltr;display:block;overflow-wrap:anywhere;margin:16px 0;text-align:left}</style>
<h1>האחסון שלך מוכן</h1><p>העתק את הכתובת, פתח את האפליקציה "קורא ספרים" ממסך הבית, לחץ במדף על "סנכרון" והדבק אותה שם.</p><code></code><button>העתק</button>
<script>const u=location.origin+(location.hash.length>40?'/'+location.hash:'');document.querySelector('code').textContent=u;document.querySelector('button').onclick=async e=>{try{await navigator.clipboard.writeText(u);e.target.textContent='הועתק'}catch{e.target.textContent='סמן והעתק ידנית'}}</script></html>`, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'" } });

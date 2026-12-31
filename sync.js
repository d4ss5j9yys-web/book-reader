// The same shelf on every device, through the reader's own private storage (the cloud folder). Everything is encrypted here, before it is sent.
// A book travels as one small document (pages, notes, title); photos, PDF pieces and recordings travel once each, as separate items.
const SYNC = (() => {
  const L = LOCAL.inside, { books, read, write, drop, keysOf, hash } = L, note = LOCAL.note, KEY = '_sync', HALF_HOUR = 18e5;
  let S = null, keys = null, state = { text: '', left: 0 }, running = false, again = false, timer, resting = 0;
  const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), unb64 = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const te = new TextEncoder, td = new TextDecoder, wrong = (m, o) => Object.assign(Error(m), o);

  // ---------- secrets ----------
  async function unlock(secret) {
    const raw = await crypto.subtle.importKey('raw', unb64(secret), 'HKDF', false, ['deriveBits', 'deriveKey']), how = info => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode('book-reader ' + info) });
    return {
      token: b64(await crypto.subtle.deriveBits(how('auth'), raw, 256)),
      box: await crypto.subtle.deriveKey(how('encryption'), raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
      sign: await crypto.subtle.deriveKey(how('names'), raw, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']), names: new Map,
    };
  }
  // What the storage sees instead of a name.
  async function mask(t) { let n = keys.names.get(t); if (!n) keys.names.set(t, n = b64(await crypto.subtle.sign('HMAC', keys.sign, te.encode(t))).slice(0, 24)); return n; }
  const docName = async id => 'b-' + await mask('book ' + id), group = async id => `f-${await mask('files ' + id)}-`, fileName = async (id, v) => await group(id) + await mask('file ' + v), placeName = async () => 'p-' + await mask('places');
  async function seal(name, head, body = new Uint8Array(0)) {
    const h = te.encode(JSON.stringify(head)), u = new Uint8Array(4 + h.length + body.length), iv = crypto.getRandomValues(new Uint8Array(12));
    new DataView(u.buffer).setUint32(0, h.length); u.set(h, 4); u.set(body, 4 + h.length);
    return new Blob([iv, await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(name) }, keys.box, u)]);
  }
  async function unseal(name, buffer) {
    const u = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(buffer, 0, 12), additionalData: te.encode(name) }, keys.box, new Uint8Array(buffer, 12))), n = new DataView(u.buffer).getUint32(0);
    return { head: JSON.parse(td.decode(u.subarray(4, 4 + n))), body: u.slice(4 + n) };
  }
  const squeeze = async (u, S) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new S('gzip'))).arrayBuffer());

  // ---------- recordings at about half the size, sample for sample ----------
  // Each sample is guessed from the two before it, and only the small difference is written (Rice coding, as in FLAC).
  function shrinkSound(buffer) {
    const v = new DataView(buffer), n = (buffer.byteLength - 44) >> 1;
    if (buffer.byteLength < 200 || buffer.byteLength & 1 || v.getUint32(0) !== 0x52494646 || v.getUint32(36) !== 0x64617461 || v.getUint16(34, true) !== 16) return null;
    const s = new Int16Array(buffer, 44), out = new Uint8Array(buffer.byteLength), z = new Uint32Array(4096);
    out.set(new Uint8Array(buffer, 0, 44));
    let at = 44, acc = 0, bits = 0;
    const put = (x, k) => { acc = acc << k | x; bits += k; while (bits >= 8) { bits -= 8; out[at++] = acc >>> bits; } acc &= (1 << bits) - 1; };      // at most 24 bits at once
    for (let i = 0; i < n; i += 4096) {
      const m = Math.min(4096, n - i);
      let sum = 0;
      for (let j = 0; j < m; j++) { const e = s[i + j] - 2 * (s[i + j - 1] || 0) + (s[i + j - 2] || 0); z[j] = (e << 1 ^ e >> 31) >>> 0; sum += z[j]; }
      const k = Math.min(15, Math.max(0, Math.floor(Math.log2(sum / m + 1))));
      put(k, 4);
      for (let j = 0; j < m; j++) { const q = z[j] >>> k; if (q < 24) { if (q) put((1 << q) - 1, q); put(0, 1); if (k) put(z[j] & (1 << k) - 1, k); } else { put(0xffffff, 24); put(z[j] >>> 10, 10); put(z[j] & 1023, 10); } }
    }
    if (bits) put(0, 8 - bits);
    return at < out.length ? { n, body: out.slice(0, at) } : null;                // null: it did not get smaller
  }
  function growSound(u, n) {
    const buffer = new ArrayBuffer(44 + 2 * n), s = new Int16Array(buffer, 44);
    new Uint8Array(buffer).set(u.subarray(0, 44));
    let at = 44, acc = 0, bits = 0;
    const get = k => { while (bits < k) { acc = acc << 8 | u[at++]; bits += 8; } bits -= k; const x = acc >>> bits & (1 << k) - 1; acc &= (1 << bits) - 1; return x; };
    for (let i = 0; i < n; i += 4096) {
      const k = get(4), m = Math.min(4096, n - i);
      for (let j = 0; j < m; j++) { let q = 0; while (q < 24 && get(1)) q++; const z = q < 24 ? q * 2 ** k + (k ? get(k) : 0) : get(10) * 1024 + get(10), e = z >>> 1 ^ -(z & 1); s[i + j] = e + 2 * (s[i + j - 1] || 0) - (s[i + j - 2] || 0); }
    }
    return buffer;
  }

  // ---------- the storage ----------
  const WHY = { 403: 'האחסון הזה כבר מחובר למכשיר אחר. העתק ממנו את קוד החיבור.', 404: 'האחסון ריק או נמחק. נתק וחבר מחדש.', 429: 'המכסה היומית של Cloudflare נגמרה. הסנכרון ימשיך מחר.', 507: 'האחסון בענן מלא. אפשר לכבות את סנכרון ההקלטות או למחוק ספרים.' };
  async function call(method, path, { body, base, url = S.url, token = keys.token, ms = 9e4, keepalive } = {}) {
    let r;
    try { r = await fetch(`${url}/v1/${path}`, { method, body, keepalive, headers: { authorization: 'Bearer ' + token, ...(base !== undefined ? { 'x-base': String(base) } : {}) }, signal: AbortSignal.timeout(ms) }); } catch (e) { throw wrong('אין חיבור לענן כרגע', { offline: true, cause: e }); }
    if (r.ok || r.status === 409 || r.status === 404 && method === 'GET' && path.startsWith('item/')) return r;
    throw wrong(WHY[r.status] || `הענן החזיר שגיאה ${r.status}`, { status: r.status });
  }
  const send = async (name, blob, base, o) => { const r = await call('PUT', 'item/' + name, { body: blob, base, ...o }); return r.status === 409 ? null : (await r.json()).seq; };      // null: another device was first
  async function fetchItem(name) { const r = await call('GET', 'item/' + name); if (r.status === 404) return null; const seq = +r.headers.get('x-seq'); return { seq, ...await unseal(name, await r.arrayBuffer()) }; }
  const persist = () => S && write('files', KEY, S);

  // ---------- a book as a document ----------
  const FIELDS = ['id', 'state', 'text', 'source', 'error', 'photo', 'pdf', 'n', 'pv', 'whole'], known = v => v !== undefined && v !== null && v !== false && v !== 0;
  const slim = p => Object.fromEntries(FIELDS.filter(f => known(p[f])).map(f => [f, f === 'state' && p[f] === 'work' ? 'wait' : p[f]]));
  const pageSig = p => hash(JSON.stringify(slim(p)));
  const paper = b => ({ id: b.id, title: b.title || '', voice: b.voice, text: b.text || 1, cover: b.cover || 0, pages: b.pages.map(slim), ...(b.part ? { part: b.part } : {}), ...(b.queue ? { queue: b.queue } : {}), marks: [...b.marks || []].sort((x, y) => x.id < y.id ? -1 : 1) });
  const sigOf = d => hash(JSON.stringify([d.title, d.text, d.cover, d.pages, d.marks, ...(d.part ? [d.part] : []), ...(d.queue ? [d.queue] : [])])), baseOf = d => ({ title: d.title, cover: d.cover, pages: Object.fromEntries(d.pages.map(p => [p.id, pageSig(p)])) });
  const sigs = new WeakMap, sig = b => { const c = sigs.get(b); if (c && c.time === b.time && c.n === b.pages.length && c.q === b.queue?.t) return c.sig; const s = sigOf(paper(b)); sigs.set(b, { time: b.time, n: b.pages.length, q: b.queue?.t, sig: s }); return s; };
  const rank = p => p.source === 'hand' ? 3 : p.state === 'ok' ? 2 : p.state === 'error' ? 1 : 0;
  // base: what both devices last agreed on. What only one of them changed since is taken from it.
  async function merge(d, base) {
    if (!/^\w{1,24}$/.test(d.id) || !d.pages.every(p => /^\w{1,24}$/.test(p.id))) throw Error('מסמך לא תקין בענן');
    const fresh = !books[d.id], b = books[d.id] ||= { id: d.id, title: d.title, voice: d.voice || 'f', pages: [], next: 0, tail: '', segments: [], text: d.text, cover: d.cover, marks: [], time: d.time }, time = Math.max(b.time || 0, d.time || 0), now = Date.now();
    const here = new Map(b.pages.map(p => [p.id, p])), there = new Set(d.pages.map(p => p.id)), before = b.pages.slice(0, b.next).map(p => p.id + hash(p.text || '')), out = [], old = [];
    let changed = fresh;
    const take = (p, r) => { for (const f of [...FIELDS, 'again', 'tries', 'far']) delete p[f]; Object.assign(p, { text: '' }, slim(r)); if (p.state === 'wait') p.far = now; changed = true; return p; };
    for (const r of d.pages) {
      const p = here.get(r.id), was = base?.pages[r.id];
      if (!p) { if (!was || was !== pageSig(r)) out.push(take({}, r)); continue; }      // not here: new there, or deleted here
      const mine = pageSig(p), theirs = pageSig(r);
      if (mine !== theirs && (mine === was || theirs !== was && rank(r) >= rank(p))) { if ((p.pv || 0) !== (r.pv || 0)) old.push(p.id); take(p, r); } else if (p.far) p.far = now;
      out.push(p);
    }
    for (const p of b.pages) if (!there.has(p.id)) { if (base?.pages[p.id] === pageSig(p)) { old.push(p.id); changed = true; } else out.push(p); }
    b.pages = out;
    if (!base || d.title !== base.title) b.title = d.title || b.title;
    const part = L.parted(d.part); if (part && part.t > (b.part?.t || 0)) b.part = part;
    const queue = L.queued(d.queue), said = queue && queue.t > (b.queue?.t || 0); if (said) { b.queue = queue; if (!queue.off) for (const p of b.pages) if (p.again || p.state === 'wait') p.far = now; }      // the device that said to go on is the one that reads
    if (base ? d.cover !== base.cover : d.cover && d.cover !== b.cover) { b.cover = d.cover; old.push(b.id + '_cover'); }
    b.text = Math.max(b.text || 1, d.text || 1);
    const marks = new Map((b.marks || []).map(m => [m.id, m])), was = JSON.stringify([...marks.values()]);
    for (const m of (d.marks || []).map(L.marked)) if (!marks.has(m.id) || marks.get(m.id).time < m.time) marks.set(m.id, m);
    b.marks = [...marks.values()];
    if (changed) await (before.every((k, i) => out[i] && k === out[i].id + hash(out[i].text || '')) && !fresh ? L.settle(b) : L.rebuild(b));
    b.time = time; sigs.delete(b);
    await write('books', b.id, b);
    for (const k of old) await drop('files', k);
    if (changed || said || was !== JSON.stringify(b.marks) || old.length) redraw.add(b.id); else titles = true;
  }
  const redraw = new Set; let titles = false;

  // ---------- where the reader is ----------
  const placeOf = id => ({ at: +store('at-' + id) || 0, pg: +store('pg-' + id) || 0, t: +store('placed-' + id) || (store('pg-' + id) ? 1 : 0) });
  function applyPlaces() {
    for (const [id, p] of Object.entries(S.places || {})) {
      if (!books[id] || p.t <= placeOf(id).t) continue;
      if (book?.id === id && !$('#reader').hidden) { if (!want && words[p.at] && Math.abs(p.at - cur) > 5) offer(p); continue; }      // the book is open: ask, do not move the page
      store('at-' + id, p.at); store('pg-' + id, p.pg); store('placed-' + id, p.t);
    }
    if (!book) { const l = Object.keys(books).map(id => [id, placeOf(id).t]).sort((a, b) => b[1] - a[1])[0]; if (l?.[1] > 1 && l[0] !== store('last')) { store('last', l[0]); titles = true; } }
  }
  function offer(p) { $('#goon span').textContent = `במכשיר השני הגעת לעמוד ${p.pg || 1}. לעבור לשם?`; $('#goon').hidden = false; $('#goto').onclick = () => { $('#goon').hidden = true; if (words[p.at]) place(p.at, true); }; }
  $('#goonx').onclick = () => { $('#goon').hidden = true; if (book) store('placed-' + book.id, Date.now()); movedNow(); };
  async function pushPlaces(o) {
    if (!S || !keys) return;
    const mine = Object.fromEntries(Object.keys(books).map(id => [id, placeOf(id)]).filter(([, p]) => p.t)), all = { ...S.places };
    let news = false;
    for (const id in mine) if (mine[id].t > (all[id]?.t || 0)) { all[id] = mine[id]; news = true; }
    if (!news) return;
    const name = await placeName(), seq = await send(name, await seal(name, all), S.remote[name] || 0, o);
    if (seq) { S.places = all; S.remote[name] = seq; await persist(); } else again = true;
  }
  let moveT = 0;
  const movedNow = () => { clearTimeout(moveT); moveT = 0; if (S && navigator.onLine && Date.now() > resting) pushPlaces({ keepalive: true, ms: 2e4 }).catch(() => {}); };
  function moved() { if (S && !moveT) moveT = setTimeout(movedNow, 4e4); if (!$('#goon').hidden && want) $('#goon').hidden = true; }

  // ---------- files and recordings ----------
  // key: where it lies on the device; v: its name with its version, because a photo or a cover may be replaced.
  async function filesOf(b) {
    const l = b.pages.filter(p => p.photo).map(p => ({ key: p.id, v: `${p.id}@${p.pv || 0}` }));
    for (const id of new Set(b.pages.map(p => p.pdf).filter(Boolean))) { l.push({ key: id, v: id }); const f = await read('files', id); if (f?.size) for (let i = 0; i * L.PIECE < f.size; i++) l.push({ key: `${id}.${i}`, v: `${id}.${i}` }); }
    for (const key of L.inksOf(b)) l.push({ key, v: key, ink: true });
    if (b.cover) l.push({ key: b.id + '_cover', v: `${b.id}_cover@${b.cover}` });
    return l;
  }
  const spoken = new Map;
  function stemsOf(b) {
    const k = `${b.rev || 0}/${b.segments.length}/${b.time}`, c = spoken.get(b.id);
    if (c?.k === k) return c.l;
    const l = [...new Set(b.segments.flatMap(s => [true, false].flatMap(skip => { const h = hash(L.speech(s.paras, skip).text); return ['f', 'm'].map(v => `${b.id}_${h}_${v}`); })))];
    spoken.set(b.id, { k, l }); return l;
  }
  async function upload(b, { key, v, sound }) {
    const f = await read('files', key); if (!f) return;
    let head = { key }, body;
    if (sound) { const about = await read('voices', key); if (about?.clean !== 3) return; head.about = about; const s = shrinkSound(f); if (s) { head.n = s.n; body = s.body; } }
    if (!body) if (f instanceof ArrayBuffer) body = new Uint8Array(f); else head.value = f;
    const name = await fileName(b.id, v), seq = await send(name, await seal(name, head, body), 0);
    if (S) S.remote[name] = seq || 1;
  }
  const coming = {};
  const download = (b, { key, v, sound }) => coming[key] ||= (async () => {
    const name = await fileName(b.id, v), r = S.remote[name] ? await fetchItem(name) : null;
    if (!r) { if (S.remote[name]) S.remote[name] = 0; return false; }
    if (r.head.key !== key) throw Error('פריט לא תקין בענן');
    if (!books[b.id]) return false;
    const f = 'value' in r.head ? r.head.value : r.head.n ? growSound(r.body, r.head.n) : r.body.buffer;
    if (sound) await L.keep(key, f, r.head.about); else await write('files', key, f);
    return true;
  })().finally(() => delete coming[key]);
  // Asked for by the app itself, when it needs something before its turn came.
  async function file(key) {
    if (!S || !keys) return;
    for (const b of Object.values(books)) { const f = String(key).startsWith(b.id + '_') || b.pages.some(p => p.id === key) ? (await filesOf(b)).find(f => f.key === key) : null; if (f) return await download(b, f).catch(() => false) ? read('files', key) : undefined; }
  }
  const sound = async (id, stem) => { try { return !!(S && keys && navigator.onLine && books[id] && S.remote[await fileName(id, stem)] && await download(books[id], { key: stem, v: stem, sound: true })); } catch (e) { note('sync sound: ' + e.message); return false; } };
  async function plan(b, sounds) {
    const l = [], have = new Set(await keysOf('files')), told = new Set(await keysOf('voices'));
    for (const f of sounds ? stemsOf(b).map(k => ({ key: k, v: k, sound: true })) : await filesOf(b)) {
      const mine = have.has(f.key) && (!f.sound || told.has(f.key)), theirs = !!S.remote[await fileName(b.id, f.v)];
      if (mine !== theirs) l.push({ ...f, up: mine });
    }
    return l;
  }

  // ---------- one round ----------
  async function pull() {
    for (;;) {
      const d = await (await call('GET', 'list?since=' + S.seq)).json(), docs = [];
      if (d.era !== S.era) { Object.assign(S, { era: d.era, seq: 0, remote: {}, docs: {}, places: S.places }); if (d.items.length || d.seq) continue; }      // a new storage: everything is sent again
      for (const [name, seq, gone] of d.items) { if (S.remote[name] === seq) continue; if (name[0] === 'f') S.remote[name] = gone ? 0 : seq; else docs.push(name); }
      for (const name of docs) {
        const r = await fetchItem(name).catch(e => { if (e.offline || e.status) throw e; note('sync item: ' + e.message); });
        if (!r) continue;
        if (name[0] === 'p') { S.places = { ...S.places, ...r.head }; S.remote[name] = r.seq; continue; }
        const doc = JSON.parse(td.decode(await squeeze(r.body, DecompressionStream))), id = doc.id;
        if (!S.dead.includes(id)) {
          if (doc.gone) { if (books[id]) { await L.forget(books[id]); redraw.add(id); note('sync: a book was deleted on another device'); } S.docs[id] = { gone: true }; }
          else { await merge(doc, S.docs[id]?.base); S.docs[id] = { base: baseOf(doc), sig: sigOf(doc) }; }
        }
        S.remote[name] = r.seq;
      }
      S.seq = d.seq; await persist();
      if (!d.more) return;
    }
  }
  async function push() {
    for (const id of [...S.dead]) {
      const name = await docName(id), seq = await send(name, await seal(name, {}, await squeeze(te.encode(JSON.stringify({ id, gone: true })), CompressionStream)), S.remote[name] || 0);
      if (!seq) { again = true; return; }
      S.remote[name] = seq; await call('DELETE', 'group/' + await group(id)); S.docs[id] = { gone: true }; S.dead = S.dead.filter(x => x !== id); await persist();
    }
    for (const b of Object.values(books)) {
      if (!b.pages.length || S.docs[b.id]?.sig === sig(b)) continue;
      for (const f of await plan(b, false)) if (f.ink && f.up) await upload(b, f);      // a drawing goes before the note that shows it
      const d = { ...paper(b), time: b.time }, name = await docName(b.id), body = await squeeze(te.encode(JSON.stringify(d)), CompressionStream), seq = await send(name, await seal(name, {}, body), S.remote[name] || 0);
      if (!seq) { again = true; return; }                                        // changed there meanwhile: take that first, then send again
      S.remote[name] = seq; S.docs[b.id] = { base: baseOf(d), sig: sigOf(d) }; await persist();
    }
  }
  async function files() {
    const order = Object.values(books).filter(b => b.pages.length).sort((x, y) => (y.id === book?.id) - (x.id === book?.id) || !!x.queue?.off - !!y.queue?.off || placeOf(y.id).t - placeOf(x.id).t || y.time - x.time), jobs = [];
    for (const sounds of S.sound ? [false, true] : [false]) for (const b of order) for (const f of await plan(b, sounds)) jobs.push([b, f]);
    let n = 0, more = false, error;
    status(jobs.length ? 'מסנכרן' : '', jobs.length);
    const one = async () => {
      while (jobs.length && !again && !error && S && !document.hidden) {
        const [b, f] = jobs.shift();
        try { if (f.up) await upload(b, f); else if (await download(b, f) && f.v === f.key && /_pdf_\w+$/.test(f.key)) more = true; } catch (e) { if (e.offline || e.status || e.name === 'QuotaExceededError') error = e; else { note('sync file: ' + e.message); } }
        status('מסנכרן', jobs.length); if (++n % 10 === 0) await persist();
      }
    };
    await Promise.all([one(), one(), one()]);
    if (error) throw error;
    if (more || jobs.length && again) again = true;                              // a PDF's pieces are known only after its first part
    if (jobs.length && !again) status('ממשיך כשהאפליקציה פתוחה', jobs.length);
    await persist();
  }
  function status(text, left = 0) { state = { text, left }; draw(); }
  async function screen() {
    const ids = [...redraw]; redraw.clear();
    if (book && ids.includes(book.id)) { const id = book.id; if (!books[id]) { await CHAPTERS.back(); say('הספר נמחק במכשיר אחר', 5000); } else { const b = await api('book/' + id); if (book?.id === id) update(b); } }
    titles ||= ids.length > 0;
    if (titles && !book && !managing && !CHAPTERS.busy && !document.querySelector('dialog[open]')) { titles = false; const y = scrollY; await CHAPTERS.refresh(); scrollTo(0, y); }
  }
  async function run() {
    if (!S || !keys) return;
    if (running) { again = true; return; }
    if (!navigator.onLine || document.hidden || Date.now() < resting) return;
    running = true;
    try {
      await L.load();
      for (let k = 0; k < 500; k++) {
        again = false;
        await pull(); applyPlaces(); await screen(); await push(); if (again) continue;
        await pushPlaces();
        for (const b of Object.values(books)) L.goOn(b, true);                   // pages left waiting for half an hour by the device that was reading them
        await files();
        if (!again) { S.last = Date.now(); S.error = ''; await persist(); if (!state.left) status(''); break; }
      }
    } catch (e) {
      if (S) { S.error = e.message; note('sync: ' + e.message + (e.status ? ` (${e.status})` : '')); if (e.status) resting = Date.now() + (e.status === 429 || e.status === 507 || e.status === 403 ? 36e5 : 6e4); }
      status('');
    } finally { running = false; }
  }
  const soon = (ms = 4000) => { clearTimeout(timer); timer = setTimeout(run, ms); };
  Object.assign(LOCAL.cloud, { on: () => !!S, touch: () => S && soon(), spoken: () => S && S.sound && soon(8000), file, sound, removed: async id => { if (S) { S.dead.push(id); S.docs[id] = { gone: true }; await persist(); soon(500); } } });
  addEventListener('online', () => soon(500));
  document.addEventListener('visibilitychange', () => { if (document.hidden) movedNow(); else soon(300); });
  $('#a').addEventListener('pause', () => setTimeout(() => want || movedNow(), 1500));
  setInterval(() => document.hidden || running || run(), 45e3);

  // ---------- joining ----------
  const parse = t => { const m = t.trim().match(/^(?:https:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev)\/?(?:#([\w-]{43}))?$/i); return m && { url: 'https://' + m[1].toLowerCase(), secret: m[2] }; };
  async function connect(text) {
    const p = parse(text);
    if (!p) throw Error('הכתובת לא תקינה. היא מסתיימת ב-workers.dev, ובמכשיר נוסף ממשיכה בקוד ארוך.');
    const secret = p.secret || b64(crypto.getRandomValues(new Uint8Array(32))), k = await unlock(secret);
    const r = await call('POST', 'claim', { url: p.url, token: k.token, ms: 2e4 }), d = await r.json().catch(() => null);
    if (!d?.era) throw Error('בכתובת הזאת אין אחסון של האפליקציה.');
    keys = k; S = { url: p.url, secret, era: d.era, seq: 0, remote: {}, docs: {}, places: {}, dead: [], sound: true, last: 0, error: '' }; resting = 0;
    await persist(); navigator.storage?.persist?.(); note('sync: connected'); run();
  }
  async function disconnect() { S = null; keys = null; again = false; await drop('files', KEY); status(''); }

  // ---------- the window ----------
  const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'הרגע' : m < 60 ? `לפני ${m} דק'` : new Date(t).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  function draw() {
    if (!$('#cloud').open) return;
    $('#cloudoff').hidden = !!S; $('#cloudon').hidden = !S; if (!S) return;
    $('#cloudstate').textContent = S.error && !state.text ? S.error : state.left ? `${state.text}: נותרו ${state.left} פריטים. השאר את האפליקציה פתוחה.` : state.text || (S.last ? `הכול מסונכרן. עודכן ${ago(S.last)}.` : 'מסנכרן…');
    $('#cloudsound').textContent = S.sound ? 'מסונכרנות' : 'לא מסונכרנות'; $('#cloudsound').setAttribute('aria-pressed', S.sound);
  }
  for (const e of document.querySelectorAll('.cloudopen')) e.onclick = () => { $('#sheet').close(); $('#shelfmenu').close(); $('#cloud').showModal(); draw(); };
  $('#cloudclose').onclick = () => $('#cloud').close();
  $('#cloudform').onsubmit = async e => { e.preventDefault(); const b = $('#cloudgo'); b.disabled = true; $('#cloudmsg').textContent = 'מתחבר…'; try { await connect($('#cloudin').value); $('#cloudin').value = ''; $('#cloudmsg').textContent = ''; draw(); } catch (x) { note('sync connect: ' + x.message); $('#cloudmsg').textContent = x.message; } finally { b.disabled = false; } };
  $('#cloudcode').onclick = async () => { const t = `${S.url}/#${S.secret}`; try { await navigator.clipboard.writeText(t); $('#cloudcode').textContent = 'הקוד הועתק'; } catch { $('#cloudcode').textContent = 'לא הועתק'; } setTimeout(() => $('#cloudcode').textContent = 'העתק את קוד החיבור', 3000); };
  $('#cloudnow').onclick = () => { resting = 0; S.error = ''; status('מסנכרן'); run(); };
  $('#cloudsound').onclick = async () => { S.sound = !S.sound; await persist(); draw(); again = true; soon(500); };
  sureTap($('#cloudleave'), 'לחץ שוב לניתוק', async () => { await disconnect(); draw(); say('המכשיר נותק. הספרים נשארו בו.', 5000); });

  const ready = (async () => { const s = await read('files', KEY).catch(() => null); if (s) { keys = await unlock(s.secret); S = s; run(); } })();
  study.moved = moved; study.shared = () => !!S;
  return { run, moved, connect, disconnect, ready, on: () => !!S, test: { shrinkSound, growSound, state: () => S, get running() { return running; }, get left() { return state.left; } } };
})();

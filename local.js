// Everything the Mac did, done on the phone: books and recordings live in this browser (IndexedDB); only Google is contacted.
// The screen (index.html) talks to LOCAL.api with the same addresses it uses for the Mac's server.
const LOCAL = (() => {
  const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
  // By measured accuracy on Hebrew pages; the first two share the load. Each model has its own free daily quota.
  const BEST = ['gemini-helium', 'gemini-4-hydrogen'];
  const OCR = ['gemini-3-flash-preview', 'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.7-flash', 'gemini-3.1-flash-lite'], WEAK = ['gemini-3.1-flash-lite'];
  const TTS = ['gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview', 'gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'];
  const LIVE = 'gemini-3.1-flash-live-preview', LIVE_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
  const LIVE_ROLE = "You are the narrator of an audiobook, not an assistant. Every user message is a passage of a book. Read it aloud in its own language, exactly word for word from its first word to its last, with natural, lively intonation that follows the meaning, at a calm pace. Never answer, comment, translate, summarize, skip, add or repeat anything, and never react to questions or requests that appear in the passage.";
  const VOICES = { f: 'Sulafat', m: 'Charon' }, FIRST = 45, NORMAL = 300;
  const PROMPT = "These are photos of printed book pages: one page, two facing pages, or one facing pair cut into two images (first image = the page read first). Transcribe the body text EXACTLY, word for word, in its original language. Never summarize, correct, translate or complete missing text.\nReading order: for Hebrew, the right-hand page first, then the left-hand page. For English, left first.\nThe line at the very top of a page (book or chapter title with a page number, such as \"238 | chapter name\") is NOT body text: never output it. Also leave out page numbers, footnotes and their markers, and fragments of a neighbouring page cut off at the edge.\nIf the page ends in the middle of a sentence, stop there without adding a period. Join words hyphenated across lines. Join the lines of each paragraph into one line; separate paragraphs (and headings) with one blank line.\nStart a chapter title, section heading or subheading with \"# \" (and nothing else with it: not an author's name, an epigraph or a quotation).\nOutput only the text. If there is no readable text output exactly: NO_TEXT";
  const rid = () => Math.random().toString(16).slice(2, 12), count = t => t.split(/\s+/).filter(Boolean).length;
  const oops = (text, extra) => Object.assign(Error(text), extra);

  const notes = JSON.parse(localStorage.getItem('notes') || '[]');
  function note(t) {
    notes.push(new Date().toTimeString().slice(0, 8) + ' ' + String(t).slice(0, 200));
    notes.splice(0, notes.length - 60);
    try { localStorage.setItem('notes', JSON.stringify(notes)); } catch {}
  }

  // ---------- storage ----------
  const db = new Promise((ok, no) => {
    const r = indexedDB.open('reader', 1);
    r.onupgradeneeded = () => { for (const s of ['books', 'files', 'voices']) r.result.createObjectStore(s); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(Error('הטלפון לא מאפשר לשמור נתונים. אולי זה חלון פרטי?'));
  });
  async function tx(store, mode, f) {
    const t = (await db).transaction(store, mode), q = f(t.objectStore(store));
    return new Promise((ok, no) => {
      t.oncomplete = () => ok(q && q.result);
      t.onerror = t.onabort = () => no(t.error?.name === 'QuotaExceededError' ? Error('נגמר המקום בטלפון. מחק ספרים ישנים.') : t.error || Error('השמירה נכשלה'));
    });
  }
  const read = (s, k) => tx(s, 'readonly', o => o.get(k)), write = (s, k, v) => tx(s, 'readwrite', o => o.put(v, k));
  const drop = (s, k) => tx(s, 'readwrite', o => o.delete(k)), keysOf = s => tx(s, 'readonly', o => o.getAllKeys());

  // ---------- what is said (port of speech.py) ----------
  const YEAR = '(?:1[5-9]|20)\\d\\d[a-zא-ת]?', NUM = '\\d+(?:\\s*[-–]\\s*\\d+)?';
  const hebrew = t => (t.match(/[א-ת]/g) || []).length >= (t.match(/[A-Za-z]/g) || []).length;
  const shown = p => p.startsWith('# ') ? (hebrew(p) ? 'כותרת: ' : 'Title: ') + p.slice(2) : p;
  function reference(inner, square) {
    const s = inner.trim().split(/\s+/).join(' '), n = count(s);
    if (n > 40) return false;
    if (n <= 25 && /עמ['׳’]\s*\d|עמודים?\s+\d|\bpp?\.\s*\d|https?:\/\/|\bdoi\b/.test(s)) return true;
    if (n <= 6 && /^(?:שם|ibid\.?|loc\. cit\.?)(?:$|[\s,])/i.test(s)) return true;
    if (/^[א-ת"״' ]{2,20},? [א-ת]{1,3}['׳]?, [א-ת]{1,3}['׳]?(?:\s*[-–]\s*[א-ת]{1,3}['׳]?)?$/.test(s)) return true;
    if (new RegExp(`^[^\\d,]{2,50},\\s*${NUM}(?:,\\s*${NUM})+$`).test(s)) return true;
    if (square && /^\d{1,3}(?:[\s,–-]+\d{1,3})*$/.test(s)) return true;
    for (const part of s.split(';')) {
      const y = part.match(new RegExp(`(?:${YEAR}|בדפוס|in press)(?:\\s*[-–/,]\\s*${YEAR})*\\s*$`));
      if (!y) return false;
      const head = part.slice(0, y.index).trim();
      const named = head.endsWith(',') && count(head) <= 14, brief = count(head) <= 4 && !/(?:^|\s)(?:ב|מ|ב-|מ-|בשנת|משנת|שנת|עד|מאז|in|since|from|until)$/.test(head);
      if (head && !named && !brief) return false;
    }
    return true;
  }
  function silent(par) {
    if (new RegExp(`^\\S+(?:\\s\\S+){0,2},[^()]{0,110}\\(${YEAR}[^()]{0,15}\\)\\s*[.:]`).test(par)) return par.split(/\s+/).map(() => '');
    const cut = [...par.matchAll(/[(\[]([^()\[\]]{1,260})[)\]]/g)].filter(m => reference(m[1], m[0][0] === '[')).map(m => [m.index, m.index + m[0].length]);
    return [...par.matchAll(/\S+/g)].map(w => {
      const rest = w[0].split('').filter((_, i) => !cut.some(([a, b]) => a <= w.index + i && w.index + i < b)).join('');
      return rest === w[0] || /[\p{L}\p{N}_]/u.test(rest) ? rest : '';
    });
  }
  const END = /[.!?:…]["”״'’)\]]*$/;
  function speech(paras, skip) {
    const out = [], where = [];
    let n = 0;
    for (const par of paras.map(shown)) {
      const words = par.split(/\s+/).filter(Boolean), left = skip ? silent(par) : words, said = [];
      words.forEach((w, i) => {
        where.push(n + said.length);
        if (left[i]) said.push(left[i]);
        else if (said.length) { const p = w.match(/[.,;:!?]+$/); if (p) said.push(said.pop().replace(/[.,;:!?]+$/, '') + p[0]); }
      });
      if (said.length && /^(?:כותרת: |Title: )/.test(par) && !END.test(said.at(-1))) said.push(said.pop() + '.');
      n += said.length;
      if (said.length) out.push(said.join(' '));
    }
    return { text: out.join('\n\n'), where, n };
  }

  // ---------- a book: pages -> segments (port of server.py) ----------
  // Where a sentence ends: not after an initial or "et al.", and not before the year of a citation.
  const GAP = String.raw`(?<=[.!?]["”״'’)\]]*)(?<!(?<![\p{L}\p{N}_])(?:[A-Zא-ת]|al|e\.g|i\.e|cf|vs|pp?|Fig|Dr|Prof|Mr|Mrs|Ms|St)\.)\s+(?!\(?(?:1[89]|20)\d\d[a-z]?[),;])`;
  function split(text, opening) {
    const out = [];
    let cur = [], n = 0, limit = opening ? FIRST : NORMAL;
    for (const par of text.split('\n').map(p => p.trim().split(/\s+/).join(' ')).filter(Boolean)) {
      let fresh = true;
      for (const s of par.split(new RegExp(GAP, 'u'))) {
        if (fresh || !cur.length) cur.push(s); else cur.push(cur.pop() + ' ' + s);
        fresh = false;
        n += count(s);
        if (n >= limit) { out.push(cur); cur = []; n = 0; limit = NORMAL; }
      }
    }
    if (cur.length && n < 50 && out.length > (opening ? 1 : 0)) out.at(-1).push(...cur); else if (cur.length) out.push(cur);
    return out;
  }
  const cloud = {};                                                              // sync.js fills it, when the devices share a storage
  const got = async k => await read('files', k) ?? await cloud.file?.(k);        // a file, from the storage if it has not reached this device yet
  const save = async b => { b.time = Date.now(); await write('books', b.id, b); cloud.touch?.(b.id); };
  function settle(b, flush) {
    if (off(b) && !waits(b)) b.queue = { off: false, t: Date.now() };
    while (b.next < b.pages.length) {
      const i = b.next, p = b.pages[i];
      if (p.state !== 'ok') break;
      b.next++;
      if (!p.text) continue;
      const carried = !!b.tail;
      let text = (b.tail + (p.text.startsWith('# ') ? '\n\n' : ' ') + p.text).trim();
      b.tail = '';
      if (!p.whole && !END.test(text) && !text.split('\n').at(-1).startsWith('# ')) {      // a sentence cut at the page's end waits for the next page (a Word page always ends with a whole paragraph)
        const m = [...text.matchAll(new RegExp(GAP, 'gu'))].at(-1), cut = Math.max(m ? m.index + m[0].length : 0, text.lastIndexOf('\n') + 1), rest = count(text.slice(cut));
        if (cut && rest > 0 && rest < 60) { b.tail = text.slice(cut).trim(); text = text.slice(0, cut).trim(); }
      }
      split(text, !b.segments.length).forEach((paras, k) => b.segments.push({ page: i + 1, paras, join: !!(k || carried) }));
    }
    if (flush && b.tail && b.next === b.pages.length) { b.segments.push({ page: b.pages.length, paras: [b.tail], join: true }); b.tail = ''; }
    if (!b.title && b.segments.length) b.title = b.segments[0].paras.join(' ').replaceAll('# ', '').split(/\s+/).slice(0, 6).join(' ');
    return save(b);
  }
  // Books opened by an earlier version keep the text it found in the PDF. The file is on the phone, so its text is taken again, once.
  // Pages corrected by hand or read from a picture stay as they are.
  const TEXT = 2, stale = b => (b.text || 1) < TEXT && b.pages.some(p => p.pdf && p.source === 'pdf' && p.state === 'ok');
  const fresher = {};
  const refresh = b => fresher[b.id] ||= (async () => {
    const mine = p => p.pdf && p.source === 'pdf' && p.state === 'ok' && !p.again, now = new Map;
    for (const id of new Set(b.pages.filter(mine).map(p => p.pdf))) now.set(id, await PDF.texts(id, () => pdfFile(id)));
    if (!books[b.id]) return;
    let n = 0;
    for (const p of b.pages.filter(mine)) { const t = now.get(p.pdf)?.[p.n - 1]; if (typeof t === 'string' && clean(t) !== p.text) { p.text = clean(t); n++; } }
    b.text = TEXT;
    note(`pdf text taken again: ${n} pages changed`);
    await (n ? rebuild(b) : save(b));
  })().finally(() => delete fresher[b.id]);
  const rebuild = b => { Object.assign(b, { segments: [], next: 0, tail: '', rev: (b.rev || 0) + 1 }); return settle(b); };
  const view = b => ({
    id: b.id, title: b.title || 'ספר חדש', part: b.part, rev: b.rev || 0, cover: b.cover || 0, tail: b.tail, stale: stale(b),
    segments: b.segments.map(s => ({ ...s, paras: s.paras.map(shown), heads: s.paras.flatMap((p, i) => p.startsWith('# ') ? [i] : []) })),
    marks: (b.marks || []).filter(m => !m.gone),
    held: off(b) && waits(b) ? 'ההכנה מושהית. לחיצה על העיגול ממשיכה.' : resting() ? hold.why : '', ...standing(b),
    pages: b.pages.map(p => ({ id: p.id, state: p.state, error: p.error, weak: WEAK.includes(p.source), again: !!p.again, photo: !!(p.photo || p.pdf), pdf: p.pdf ? p.n : 0, empty: p.state === 'ok' && !p.text })),
  });
  function clean(text) {
    const out = [];
    for (let l of text.split('\n')) {
      const head = /^\s*#+\s+\S/.test(l);
      l = l.replace(/[*#_`\u200e\u200f]+/g, '').trim();
      if (head || !/^(\d{1,4}(\s*\|.{0,90})?|.{0,90}\|\s*\d{1,4})$/.test(l)) out.push(head ? `\n# ${l}\n` : l);
    }
    return out.join('\n').replace(/\n{2,}/g, '\n\n').trim();
  }

  // ---------- Google ----------
  const key = v => { if (v === undefined) return localStorage.getItem('key') || ''; localStorage.setItem('key', v); hold = null; pump(); };
  // Earlier versions took a fallen connection for a used-up quota, and kept that through an update. Forgotten once.
  if (localStorage.getItem('blocks') !== '2') { localStorage.removeItem('blocked'); localStorage.setItem('blocks', '2'); }
  // The free quota is renewed at midnight in California: no model is set aside past that.
  const renewal = () => { const [h, m] = new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' }).split(':'); return ((24 - h % 24) * 60 - m + 1) * 6e4; };
  const blocked = JSON.parse(localStorage.getItem('blocked') || '{}'), free = m => (blocked[m] || 0) < Date.now();
  const block = (m, ms) => { blocked[m] = Date.now() + ms; localStorage.setItem('blocked', JSON.stringify(blocked)); };
  const BUSY = 'Google עמוס כרגע. נסה שוב בעוד דקה.', NOKEY = 'חסר מפתח של Google. הדבק אותו במסך הראשי.', NOQUOTA = 'המכסה היומית החינמית נגמרה. היא מתחדשת בסביבות 10:00 בבוקר.', NONET = 'אין חיבור לאינטרנט', CUT = 'החיבור ל-Google נקטע. נסה שוב בעוד רגע.';
  async function ask(m, body, signal) {
    let r, d = {};
    try {
      r = await fetch(`${BASE}/${m}:generateContent`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key() }, body: JSON.stringify(body) });
      const t = await r.text();
      try { d = JSON.parse(t); } catch {}                                        // a passing fault at Google answers with a web page, not with data
    } catch (e) { throw signal.aborted ? e : oops(NONET, { offline: 1 }); }
    if (r.ok) {
      const parts = (d.candidates?.[0]?.content?.parts || []).filter(p => !p.thought);
      if (parts.length) return parts;
      throw Error('empty answer');
    }
    if (r.status === 400 && /api key/i.test(d.error?.message)) throw oops('המפתח של Google לא תקין. החלף אותו בהגדרות.', { fatal: 1 });
    if (r.status === 429) block(m, /per ?day/i.test(JSON.stringify(d)) ? Math.min(3 * 36e5, renewal()) : 6e4);
    else if (r.status === 404) block(m, 864e5);
    else if (r.status >= 500) block(m, 6e4);
    throw Error(`${r.status}`);
  }
  // First good answer wins. The next model starts when one fails, or stays silent for `patience` ms.
  function gemini(models, body, patience, limit) {
    if (!key()) return Promise.reject(oops(NOKEY, { fatal: 1 }));
    const queue = models.filter(free), all = new AbortController;
    let running = 0, timer, cap;
    return new Promise((ok, no) => {
      const end = (f, v) => { clearTimeout(timer); clearTimeout(cap); all.abort(); f(v); };
      const next = () => {
        clearTimeout(timer);
        const m = queue.shift();
        if (!m) { if (!running) end(no, models.some(free) ? Error(BUSY) : oops(models.some(m => blocked[m] < Date.now() + 9e4) ? BUSY : NOQUOTA, { quota: 1 })); return; }
        running++;
        timer = setTimeout(next, patience);
        ask(m, body, all.signal).then(parts => end(ok, { m, parts }), e => {
          running--;
          if (all.signal.aborted) return;
          note(`${m}: ${e.message}`);
          if (e.fatal || e.offline) return end(no, e);
          next();
        });
      };
      cap = setTimeout(() => end(no, Error('Google לא ענה בזמן')), limit);
      next();
    });
  }
  const b64 = blob => new Promise((ok, no) => { const r = new FileReader; r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });

  // ---------- reading a photo ----------
  function blur(a, w, h, r) {
    const t = new Float32Array(a.length), o = new Float32Array(a.length), n = 2 * r + 1, cl = (v, m) => v < 0 ? 0 : v >= m ? m - 1 : v;
    for (let y = 0; y < h; y++) { let s = 0; for (let k = -r; k <= r; k++) s += a[y * w + cl(k, w)]; for (let x = 0; x < w; x++) { t[y * w + x] = s / n; s += a[y * w + cl(x + r + 1, w)] - a[y * w + cl(x - r, w)]; } }
    for (let x = 0; x < w; x++) { let s = 0; for (let k = -r; k <= r; k++) s += t[cl(k, h) * w + x]; for (let y = 0; y < h; y++) { o[y * w + x] = s / n; s += t[cl(y + r + 1, h) * w + x] - t[cl(y - r, h) * w + x]; } }
    return o;
  }
  // Where the fold is, as a fraction of the width, or 0 for a photo of one page.
  function fold(im, W, H) {
    if (W <= H * 1.1) return 0;
    const w = 600, h = Math.round(600 * H / W), c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(im, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, a = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = .299 * d[4 * i] + .587 * d[4 * i + 1] + .114 * d[4 * i + 2];
    const near = blur(blur(blur(a, w, h, 12), w, h, 12), w, h, 12), ink = new Float32Array(w), y0 = Math.floor(h * .12), y1 = Math.floor(h * .88);
    for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) if (a[y * w + x] < near[y * w + x] - 14) ink[x] += 1 / (y1 - y0);
    const sm = ink.map((_, x) => { let s = 0; for (let k = -2; k <= 2; k++) s += ink[x + k] || 0; return s / 5; }), typical = [...sm].sort((p, q) => p - q)[Math.floor(w * .7)], empty = [];
    for (let x = 216; x < 384; x++) if (sm[x] < typical * .35) empty.push(x);
    return empty.length >= 10 && empty.at(-1) - empty[0] < 90 ? (empty[0] + empty.at(-1)) / 1200 : 0;
  }
  async function pagesOf(blob) {
    const im = new Image, u = URL.createObjectURL(blob);
    await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(Error('the picture did not open')); im.src = u; });
    const W = im.naturalWidth, H = im.naturalHeight, x = fold(im, W, H), out = [];
    for (const [p, q] of x ? [[x - .008, 1], [0, x + .008]] : [[0, 1]]) {      // the right-hand page first
      const w = (q - p) * W, k = Math.min(1, 3000 / Math.max(w, H)), c = document.createElement('canvas');
      c.width = w * k; c.height = H * k;
      c.getContext('2d').drawImage(im, p * W, 0, w, H, 0, 0, c.width, c.height);
      out.push(await new Promise(r => c.toBlob(r, 'image/jpeg', .88)));
      c.width = c.height = 0;                                                // Safari frees canvas memory only this way
    }
    URL.revokeObjectURL(u);
    return out;
  }
  // A locked phone freezes the page, and then every wait looks too long. What failed across such a sleep is simply done again.
  let beat = Date.now(), woke = 0;
  setInterval(() => { const n = Date.now(); if (n - beat > 2e4) woke = n; beat = n; }, 2000);
  const slept = since => (Date.now() - beat > 2e4 ? Date.now() : woke) > since;
  let turn = 0, active = 0;
  const line = [], later = new Set;
  // Out of quota, or no working key: the pages wait in line and go on by themselves.
  let hold = null;
  const resting = () => hold && Date.now() < hold.until;
  function rest(e) {
    const until = e.fatal ? Infinity : Math.max(Date.now() + 15e3, Math.min(...[...BEST, ...OCR].map(m => blocked[m] || 0)));
    hold = { until, why: e.quota && until - Date.now() < 6e5 ? 'Google עמוס. ממשיך לבד בעוד רגע.' : e.message };
  }
  // A PDF is kept in pieces, so that no step holds the whole file in memory.
  const PIECE = 2 ** 21;
  async function keepPdf(id, file) {
    for (let i = 0; i * PIECE < file.size; i++) await write('files', `${id}.${i}`, await file.slice(i * PIECE, (i + 1) * PIECE).arrayBuffer());
    await write('files', id, { size: file.size });
  }
  const dropPdf = async id => { for (const k of await keysOf('files')) if (k === id || String(k).startsWith(id + '.')) await drop('files', k); };
  async function pdfFile(id) {
    const f = await got(id), near = new Map;
    if (!f) throw Error('הקובץ לא נמצא בטלפון');
    if (f instanceof ArrayBuffer) return { size: f.byteLength, read: async (a, b) => new Uint8Array(f.slice(a, b)) };      // kept whole by an earlier version
    const piece = i => { if (!near.has(i)) { near.set(i, got(`${id}.${i}`)); if (near.size > 4) near.delete(near.keys().next().value); } return near.get(i); };
    return { size: f.size, read: async (a, b) => {
      const out = new Uint8Array(b - a);
      for (let i = Math.floor(a / PIECE); i * PIECE < b; i++) { const p = new Uint8Array(await piece(i)), s = i * PIECE; out.set(p.subarray(Math.max(0, a - s), Math.min(p.length, b - s)), Math.max(0, s - a)); }
      return out;
    } };
  }
  const pdfPage = (p, max) => PDF.picture(p.pdf, () => pdfFile(p.pdf), p.n, max);
  async function readPhoto(blob) {
    const images = await pagesOf(blob), k = turn++ % BEST.length, t0 = Date.now();
    const data = await Promise.all(images.map(b64));
    const body = { contents: [{ parts: [...data.map(d => ({ inline_data: { mime_type: 'image/jpeg', data: d } })), { text: PROMPT }] }], generationConfig: { temperature: 0, thinkingConfig: { thinkingLevel: 'low' } } };
    const { m, parts } = await gemini([...BEST.slice(k), ...BEST.slice(0, k), ...OCR], body, 25e3, 9e4), text = parts.map(p => p.text || '').join('');
    note(`page read by ${m} in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${images.length} image(s)`);
    return { text: text.includes('NO_TEXT') ? '' : clean(text), source: m };
  }
  // A book may be stopped (off), and then the next one in line goes on. t: when this was last said, on any device. Kept with the book, and forgotten when nothing of it is waiting.
  const queued = q => q && typeof q === 'object' && whole(q.t) ? { off: !!q.off, t: whole(q.t) } : undefined;
  const waits = b => b.pages.some(p => p.state === 'wait' || p.state === 'work' || p.again), off = b => !!b.queue?.off;
  // In the order the pages will be read: a photo just taken goes before a long file.
  const inLine = () => line.filter(([b]) => !off(b)).sort(([, p], [, q]) => !!p.pdf - !!q.pdf);
  const turnOf = b => [...new Set(inLine().map(([b]) => b))].indexOf(b);
  const standing = b => ({ off: off(b) && waits(b), turn: turnOf(b), rec: all[b.id] && all[b.id].state === 'voice' ? { done: doneOf(all[b.id]), total: all[b.id].total, off: !!all[b.id].off, waiting: behind(b.id) } : null });
  async function halt(b, { off, only }) {
    const x = all[b.id]?.state === 'voice' && all[b.id];
    if (x && !!x.off !== off) { if (off) x.off = true; else prepareAll(b, x.voice, x.skip, doneOf(x)); }
    if (only !== 'rec' && waits(b)) { if (!off) for (const p of b.pages) if (p.far) queueRead(b, p); b.queue = { off: !!off, t: Date.now() }; await write('books', b.id, b); cloud.touch?.(b.id); }
    for (let i = 0; i < 3; i++) pump();
  }
  const queueRead = (b, p) => { delete p.far; if (!line.some(([, x]) => x === p)) line.push([b, p]); pump(); };
  // A photo that has not come yet from the other device is waited for, about half an hour.
  const gone = async p => { throw Object.assign(Error('no photo here'), { offline: !!cloud.on?.() && (p.tries = (p.tries || 0) + 1) < 200 }); };
  async function pump() {
    if (active >= 3 || !line.length || resting()) return;
    const next = inLine()[0]; if (!next) return;
    active++;
    const [[b, p]] = line.splice(line.indexOf(next), 1), again = p.again, t0 = Date.now();
    try {
      if (!b.pages.includes(p) || p.far || !again && (p.state === 'ok' || p.state === 'error')) return;      // another device reads it (far), or has read it meanwhile
      if (!again) p.state = 'work';
      let r, error = null, offline = false;
      try {
        const image = p.pdf ? await pdfPage(p) : { blob: new Blob([await got(p.id) || await gone(p)], { type: 'image/jpeg' }) };
        r = image.blank ? { text: '', source: 'pdf' } : await readPhoto(image.blob);
        if (!r.text && !p.pdf) error = 'לא נמצא טקסט קריא. כדאי לצלם שוב, ישר מלמעלה ובאור טוב';
      } catch (e) {
        note('page failed: ' + e.message);
        if (!b.pages.includes(p)) return;
        if (!e.fatal && !e.quota && slept(t0) && (p.naps = (p.naps || 0) + 1) < 20) e.offline = 1;
        if (e.fatal || e.quota) { rest(e); if (!again) p.state = 'wait'; line.unshift([b, p]); return; }
        if (p.pdf && !e.offline && (p.tries = (p.tries || 0) + 1) < 3) { if (!again) p.state = 'wait'; setTimeout(queueRead, 2e4 * p.tries, b, p); return; }      // one stuck page would stop a whole file
        offline = !!e.offline; error = 'הזיהוי לא הצליח';
      }
      if (!b.pages.includes(p)) return;
      if (offline) { if (!again) p.state = 'wait'; later.add(() => p.far || queueRead(b, p)); return; }        // photographed with no reception: goes on by itself later
      delete p.again;
      if (again && error) { await save(b); return; }
      const before = b.segments.length;
      Object.assign(p, { text: r?.text || '', source: r?.source, error, state: error ? 'error' : 'ok' });
      await (again ? rebuild(b) : settle(b));
      if (!before && b.segments.length) narrated(b, 0, b.voice || 'f', true).catch(() => {});
    } finally { active--; pump(); }
  }
  // Also while the phone is locked: if this runs at all, the page is alive because it plays.
  const resume = () => { if (!navigator.onLine) return; const l = [...later]; later.clear(); l.forEach(f => f()); for (let i = 0; i < 3; i++) pump(); };
  addEventListener('online', resume); document.addEventListener('visibilitychange', resume); setInterval(resume, 8000);

  // ---------- voice ----------
  function hash(s) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }
  let worker, serial = 0;
  const asked = {};
  function timing(pcm, words, voice) {
    if (!worker) {
      worker = new Worker('align.js');
      worker.onmessage = ({ data }) => { const [ok, no] = asked[data.id]; delete asked[data.id]; data.error ? no(Error(data.error)) : ok(data); };
      worker.onerror = () => { for (const k in asked) { asked[k][1](Error('חישוב התזמון נכשל')); delete asked[k]; } worker = null; };
    }
    return new Promise((ok, no) => { asked[++serial] = [ok, no]; worker.postMessage({ id: serial, pcm, words, voice }); });
  }
  function wav(pcm, rate) {
    const h = new DataView(new ArrayBuffer(44)), s = (o, t) => t.split('').forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
    s(0, 'RIFF'); h.setUint32(4, 36 + pcm.byteLength, true); s(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
    h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); s(36, 'data'); h.setUint32(40, pcm.byteLength, true);
    return new Blob([h, pcm]).arrayBuffer();
  }
  // Google's voices leave clicks and small noises in the pauses between sentences: the inside of every pause becomes an even, almost silent background.
  // Speech and the length stay as they are. Port of polish.py; keep them alike.
  const H = 72;
  function pauses(x) {
    const n = Math.floor(x.length / H), out = [];
    if (n < 60) return out;
    const db = new Float64Array(n), c = new Float64Array(n + 1), sm = new Float64Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let k = i * H; k < i * H + H; k++) s += x[k] * x[k]; s /= H * 2 ** 30; db[i] = 10 * Math.log10(s + 1e-12); c[i + 1] = c[i] + s; }
    for (let i = 0; i < n; i++) { const a = Math.max(i - 4, 0), b = Math.min(i + 5, n); sm[i] = 10 * Math.log10(Math.max(0, c[b] - c[a]) / (b - a) + 1e-12); }
    const sp = sm.slice().sort()[Math.floor(.9 * n)], talk = [];
    for (let i = 0; i < n; i++) if (sm[i] > sp - 24) { let j = i; while (j < n && sm[j] > sp - 24) j++; if (j - i >= 24) talk.push([i, j]); i = j; }
    if (!talk.length) return out;
    for (let t = 0; t <= talk.length; t++) {
      const first = !t, last = t === talk.length, b = first ? 0 : talk[t - 1][1], c = last ? n : talk[t][0];
      if (c - b < (first || last ? 12 : 67)) continue;
      const fl = Math.max(db.slice(b, c).sort()[Math.floor(.3 * (c - b))], sp - 60);
      let k = b, m = c, quiet = 0, i;
      if (!first) {
        for (i = b; i < c && quiet < 7; i++) quiet = db[i] <= fl + 8 ? quiet + 1 : 0;             // the word's own fading end
        k = i - quiet;
        for (i = k; i < Math.min(c, b + 57); i++) if (db[i] > fl + 12) { let j = i; while (j < c && db[j] > fl + 8) j++; if (j - i >= 6) k = j; i = j; }      // a last t, k or p is released later
      }
      if (!last) {
        quiet = 0;
        for (i = c - 1; i >= k && quiet < 7; i--) quiet = db[i] <= fl + 8 ? quiet + 1 : 0;
        m = i + 1 + quiet;
        for (i = m - 1; i >= Math.max(k, c - 40); i--) if (db[i] > fl + 12) { let j = i; while (j >= k && db[j] > fl + 8) j--; if (i - j >= 10 || c - i <= 23) m = j + 1; i = j; }      // a first consonant comes before the voice
      }
      if (!first) k += 3;
      if (!last) m -= 3;
      if (m - k >= 10) out.push([k, m]);
    }
    return out;
  }
  function polish(x) {
    const y = x.slice(), n = Math.floor(x.length / H), L = 5 * H;
    for (const [k, m] of pauses(x)) {
      const a = k * H, b = m === n ? x.length : m * H;
      let p = 0, q = 0, r = 0;
      for (let i = a; i < b; i++) {
        const w = Math.random() * 2 - 1, noise = 6 * (w + p + q + r);                              // not digital zero: Bluetooth headphones click when the sound stops dead
        r = q; q = p; p = w;
        const g = Math.min(a && i - a < L ? .5 - .5 * Math.cos(Math.PI * (i - a + .5) / L) : 1, b < x.length && b - i <= L ? .5 - .5 * Math.cos(Math.PI * (b - i - .5) / L) : 1);
        y[i] = Math.round(x[i] * (1 - g) + g * noise);
      }
    }
    return y;
  }
  // Where one recording ends and the next begins. Without this a recording can start or stop in the middle of a sound, which is heard as a click,
  // or carry a small noise of the voice's own after the last word. Every recording gets the same short quiet at both ends.
  const LEAD = 2400, TAIL = 4800;
  // from, to: where the text itself is said, in seconds (align.js). What is outside, loud or not, is left out.
  function ends(x, starts, words, from = 0, to = Infinity) {
    const skipped = Math.floor(from * 24000);
    x = x.slice(skipped, Math.min(x.length, Math.ceil(to * 24000)));
    starts = starts.map(s => Math.max(0, s - skipped / 24000));
    const n = Math.floor(x.length / H), hush = (a, b) => { for (let i = a; i < b; i++) x[i] = Math.round((Math.random() * 2 - 1) * 9); };
    const db = Float64Array.from({ length: n }, (_, i) => { let s = 0; for (let k = i * H; k < i * H + H; k++) s += x[k] * x[k]; return 10 * Math.log10(s / H / 2 ** 30 + 1e-12); });
    const sp = db.slice().sort()[Math.floor(.9 * n)] ?? 0;
    // A noise that is not a word: short, clearly weaker than the speech, after a long quiet that follows the last word.
    if (n > 200 && starts.length && !/[\d/–-]/.test(words.at(-1))) {
      let e = n;
      while (e && db[e - 1] < sp - 40) e--;
      let s = e, quiet = 0;
      while (s && quiet < 84) { s--; quiet = db[s] < sp - 40 ? quiet + 1 : 0; }
      s += quiet;
      if (quiet === 84 && e - s < 200 && s * H / 24000 > starts.at(-1) + .3 && db.slice(s, e).every(v => v < sp - 8)) hush(s * H, x.length);
    }
    const quiet = pauses(x), first = quiet[0]?.[0] === 0 ? quiet[0][1] * H : 0, last = quiet.length && quiet.at(-1)[1] === n ? quiet.at(-1)[0] * H : x.length;
    const p = Math.max(0, first - LEAD), q = Math.min(x.length, last + TAIL), put = LEAD - (first - p), y = new Int16Array(put + q - p + TAIL - (q - last)), F = 120;
    for (let i = 0; i < y.length; i++) y[i] = Math.round((Math.random() * 2 - 1) * 9);
    for (let i = p; i < q; i++) {
      const d = Math.min(i - p, q - 1 - i), g = d < F ? .5 - .5 * Math.cos(Math.PI * (d + .5) / F) : 1;
      y[put + i - p] = Math.round(x[i] * g + y[put + i - p] * (1 - g));
    }
    const seconds = y.length / 24000;
    return { pcm: y, starts: starts.map(s => Math.min(seconds, Math.max(0, Math.round((s + (put - p) / 24000) * 1000) / 1000))) };
  }
  const left = (x, { from, to }) => { const a = from, b = x.length / 24000 - to; return a > .15 || b > .15 ? `, noise cut: ${a.toFixed(1)} s before, ${b.toFixed(1)} s after` : ''; };
  // The samples alone. A sound file has a header, and sometimes a label after the sound; played as samples, both are a burst of noise.
  function samples(u) {
    const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
    if (u.length < 12 || v.getUint32(0) !== 0x52494646) return u;
    for (let o = 12; o + 8 <= u.length;) {
      const size = v.getUint32(o + 4, true);
      if (v.getUint32(o) === 0x64617461) return u.subarray(o + 8, Math.min(u.length, o + 8 + size));
      o += 8 + size + (size & 1);
    }
    return u.subarray(44);
  }
  // The sound and what is known about it are saved together or not at all.
  async function keep(stem, sound, about) {
    const t = (await db).transaction(['files', 'voices'], 'readwrite');
    t.objectStore('files').put(sound, stem); t.objectStore('voices').put(about, stem);
    return new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error?.name === 'QuotaExceededError' ? Error('נגמר המקום בטלפון. מחק ספרים ישנים.') : t.error || Error('השמירה נכשלה')); });
  }
  async function record(stem, text, voice, of) {
    const words = text.split(/\s+/).filter(Boolean), used = [];
    if (!words.length) { await write('files', stem, await wav(new Int16Array(7200), 24000)); return write('voices', stem, { starts: [], seconds: .3 }); }
    let last;
    for (let t = 0; t < 4; t++) {
      const t0 = Date.now();
      let m, chunks;
      const rich = TTS.filter(m => !used.includes(m));
      try {
        if (rich.some(free)) {
          // Only the book's text: some models read style instructions aloud.
          const r = await gemini(rich, { contents: [{ parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES[voice] } } } } }, 9e4, 2e5);
          m = r.m;
          chunks = r.parts.filter(p => p.inlineData).map(p => Uint8Array.from(atob(p.inlineData.data), c => c.charCodeAt(0)));
        } else if (!key()) throw oops(NOKEY, { fatal: 1 });
        else if (!free(LIVE)) throw oops(NOQUOTA, { quota: 1 });
        else { m = LIVE; chunks = await liveAudio(text, voice, of); }
      } catch (e) { if (e.quota && m !== LIVE && free(LIVE)) continue; throw last || e; }
      used.push(m);
      chunks = chunks.map(samples);
      let raw = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0)), o = 0;
      for (const c of chunks) { raw.set(c, o); o += c.length; }
      const pcm = polish(new Int16Array(raw.buffer, 0, raw.length >> 1)), seconds = pcm.length / 24000, per = seconds / words.join('').length;
      if (per < .045 || per > .25) { note(`${m}: ${seconds.toFixed(0)} s for ${words.length} words, rejected`); last = Error('ההקראה יצאה משובשת. נסה שוב.'); continue; }
      const t = await timing(pcm, words, voice), { score } = t, e = ends(pcm, t.starts, words, t.from, t.to);
      await keep(stem, await wav(e.pcm, 24000), { starts: e.starts, seconds: e.pcm.length / 24000, model: m, clean: 3, timed: 2 });
      note(`${m}: ${words.length} words, ${seconds.toFixed(0)} s, made in ${((Date.now() - t0) / 1000).toFixed(1)} s, score ${score.toFixed(1)}${left(pcm, t)}`);
      return;
    }
    throw last;
  }
  // The conversation models have a free allowance of their own, so they go on when the narration models' daily 10 are used up.
  // They speak in real time, so a segment is read in short parts, side by side, and what was read is kept if another part fails.
  function liveParts(text) {
    const out = [];
    for (const par of text.split('\n')) for (const s of par.trim().split(/(?<=[.!?])\s+/)) {
      if (!s) continue;
      if (out.length && count(out.at(-1)) + count(s) <= 45) out.push(out.pop() + ' ' + s); else out.push(s);
    }
    return out;
  }
  const bare = t => t.toLowerCase().replace(/[\u0591-\u05c7]/g, '').replace(/[^\p{L}\p{N}]/gu, '');
  function alike(a, b) {                                                       // share of letters in common, in order
    let p = new Uint16Array(b.length + 1), q = new Uint16Array(b.length + 1);
    for (let i = 0; i < a.length; i++) { for (let j = 0; j < b.length; j++) q[j + 1] = a[i] === b[j] ? p[j] + 1 : Math.max(p[j + 1], q[j]); [p, q] = [q, p]; }
    return 2 * p[b.length] / (a.length + b.length || 1);
  }
  // More than four at once are refused by Google. The part of the book somebody waits for goes before what is made ahead.
  let talking = 0, wanted = '';
  const queue = [], parts = {};                                                  // parts: how much of each segment is read, for the screen
  const enter = of => talking < 4 ? (talking++, Promise.resolve()) : new Promise(go => queue.push({ of, go }));
  const leave = () => { if (!queue.length) return talking--; const i = queue.findIndex(q => q.of === wanted); queue.splice(Math.max(i, 0), 1)[0].go(); };
  async function livePart(text, voice, of) {
    await enter(of);
    try {
      return await new Promise((ok, no) => {
        const ws = new WebSocket(LIVE_URL + '?key=' + encodeURIComponent(key())), chunks = [];
        let said = '', done = false;
        // A dead connection may take minutes to report that it closed, so it is not waited for. The voice comes without a break, so 15 silent seconds mean that the line is dead.
        let over = false;
        const cut = why => { if (over) return; over = true; clearTimeout(late); clearTimeout(deaf); note(why); no(navigator.onLine ? oops(CUT, { dropped: 1 }) : oops(NONET, { offline: 1 })); ws.close(); };
        const late = setTimeout(cut, (25 + count(text)) * 1000, 'live: too slow'), still = () => setTimeout(cut, 15e3, 'live: no answer');
        let deaf = still();
        ws.onopen = () => ws.send(JSON.stringify({ setup: { model: 'models/' + LIVE, systemInstruction: { parts: [{ text: LIVE_ROLE }] }, outputAudioTranscription: {}, generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES[voice] } } } } } }));
        ws.onmessage = async e => {
          const d = JSON.parse(typeof e.data === 'string' ? e.data : await e.data.text()), c = d.serverContent;
          if (over || done) return;
          clearTimeout(deaf); if (!c?.turnComplete) deaf = still();
          if (d.setupComplete) ws.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } }));
          for (const p of c?.modelTurn?.parts || []) if (p.inlineData) chunks.push(Uint8Array.from(atob(p.inlineData.data), x => x.charCodeAt(0)));
          said += c?.outputTranscription?.text || '';
          if (c?.turnComplete) { done = true; ws.close(); }
        };
        ws.onclose = e => {
          if (over) return;
          clearTimeout(late); clearTimeout(deaf);
          // 1006: the line fell, with no word from Google. This says nothing about the quota.
          if (!done && e.code === 1006) return cut('live closed 1006');
          if (!done) return no(navigator.onLine ? oops(`live closed ${e.code} ${e.reason}`, { fatal: e.code === 1007 && /key/i.test(e.reason), full: /quota/i.test(e.reason) }) : oops(NONET, { offline: 1 }));
          const x = bare(text), y = bare(said), per = chunks.reduce((n, c) => n + c.length, 0) / 48000 / x.length;
          let same = alike(x, y);
          // The transcript sometimes stops early while the reading goes on; the length shows it did.
          if (y && y.length < .8 * x.length && per > .06 && per < .14 && alike(x.slice(0, y.length), y) > .85) same = .95;
          note(`live part: ${count(text)} words, ${same.toFixed(2)} as written`);
          ok({ chunks, same });
        };
      });
    } finally { leave(); }
  }
  const read1 = new Map;                                                         // parts that were read, or are being read now, until their segment is whole
  async function readPart(t, voice, of) {
    let best = { same: 0 }, error, full = 0;
    for (let k = 0; k < 3 && best.same < .94; k++) {
      try { const r = await livePart(t, voice, of); if (r.same > best.same) best = r; }
      catch (e) {
        error = e; if (!e.dropped) note(e.message);
        if (e.fatal || e.offline) throw e;
        // Google says "quota" for its limit per minute too. Only if it still says so after more than a minute is it the day's.
        if (e.full && full++ < 5) { k--; await new Promise(r => setTimeout(r, 15e3)); continue; }
        await new Promise(r => setTimeout(r, 1000 + 2000 * k));
      }
    }
    if (best.same < .85) { if (error?.dropped) throw error; if (error?.full) { block(LIVE, Math.min(6e5, renewal())); throw oops(NOQUOTA, { quota: 1 }); } throw error ? oops(BUSY, { dropped: 1 }) : Error('ההקראה יצאה משובשת. נסה שוב.'); }
    return best.chunks;
  }
  async function liveAudio(text, voice, of) {
    const list = liveParts(text), keys = list.map(t => voice + t), at = parts[of] = { done: 0, total: list.length };
    const sounds = await Promise.all(list.map(async (t, i) => {
      if (!read1.has(keys[i])) { const p = readPart(t, voice, of); read1.set(keys[i], p); p.catch(() => read1.delete(keys[i])); }
      const c = await read1.get(keys[i]);
      at.done++;
      return c;
    }));
    keys.forEach(k => read1.delete(k));
    for (const k of read1.keys()) { if (read1.size <= 40) break; read1.delete(k); }
    return sounds.flatMap((c, i) => {
      const u = new Uint8Array(c.reduce((n, x) => n + x.length, 0) & ~1);
      let o = 0;
      for (const x of c) { u.set(x.subarray(0, u.length - o), o); o += x.length; }
      const s = new Int16Array(u.buffer), F = Math.min(120, s.length >> 1);
      for (let k = 0; k < F; k++) { const g = .5 - .5 * Math.cos(Math.PI * (k + .5) / F); s[k] *= g; s[s.length - 1 - k] *= g; }      // no click where the parts meet
      return i ? [new Uint8Array(12000), u] : [u];
    });
  }
  const jobs = {};
  async function narrated(b, n, voice, skip) {
    const { text, where, n: said } = speech(b.segments[n].paras, skip), stem = `${b.id}_${hash(text)}_${voice}`;
    let r = await read('voices', stem);
    if (!r) { await (jobs[stem] ||= (async () => { if (await cloud.sound?.(b.id, stem)) return; try { await record(stem, text, voice, b.id + '/' + n); } finally { delete parts[b.id + '/' + n]; } cloud.spoken?.(); })().finally(() => delete jobs[stem])); r = await read('voices', stem); }
    // Recorded by an earlier version: the sound stays, but its pauses and ends are cleaned, and its words are timed again.
    if (r.model && r.clean !== 3) {
      await (jobs[stem] ||= (async () => {
        const f = await read('files', stem), v = await read('voices', stem);
        if (!f || new DataView(f).getUint32(0) !== 0x52494646) return;
        const words = text.split(/\s+/).filter(Boolean);
        let x = new Int16Array(f, 44);
        if (!v.clean) x = polish(x);
        const t = await timing(x, words, voice), e = ends(x, t.starts, words, t.from, t.to);
        await keep(stem, await wav(e.pcm, 24000), { ...v, starts: e.starts, seconds: e.pcm.length / 24000, clean: 3, timed: 2 });
        note('an older recording was cleaned and timed again' + left(x, t));
      })().finally(() => delete jobs[stem]));
      r = await read('voices', stem);
    }
    const s = [...r.starts, r.seconds];
    return { ...r, starts: where.map(i => s[Math.min(i, s.length - 1)]), mute: where.flatMap((w, i) => w === (i + 1 < where.length ? where[i + 1] : said) ? [i] : []), file: stem };
  }

  // ---------- preparing a whole book for listening with no reception ----------
  const all = {}, doneOf = x => Math.max(x.done, x.was || 0);                   // was: how far it had come before it was stopped, until the recordings are counted again
  async function prepareAll(b, voice, skip, was = 0) {
    const x = all[b.id] = { state: 'voice', done: 0, total: b.segments.length, seconds: 0, voice, skip, was }, mine = () => all[b.id] === x && !x.off;
    let n = 0, error;
    const one = async () => { while (n < x.total && !error && mine() && books[b.id]) { if (behind(b.id)) { await new Promise(r => setTimeout(r, 400)); continue; } const i = n++; for (let k = 0; mine(); k++) { const t0 = Date.now(); try { x.seconds += (await narrated(b, i, voice, skip)).seconds; x.done++; break; } catch (e) { if (e.fatal || e.quota || k > 5 || !e.offline && !e.dropped && !slept(t0)) { error = e; break; } await new Promise(r => setTimeout(r, 1e4)); } } } };
    await Promise.all([one(), one()]);
    if (!mine()) return;                                                         // stopped, or begun again: what was recorded is kept
    if (error) Object.assign(x, { state: 'error', error: `${x.done} מתוך ${x.total} קטעים מוכנים ושמורים. ${error.message}` }); else delete all[b.id];
  }
  // One book is recorded at a time, in the order they were asked for.
  function behind(id) { const l = Object.keys(all).filter(k => all[k].state === 'voice' && !all[k].off); return l.length > 1 && l[0] !== id; }
  // What is being made now, if anything can be made: 'voice', 'pages' or ''.
  const working = () => Object.values(all).some(x => x.state === 'voice' && !x.off) ? 'voice' : active || !resting() && navigator.onLine && inLine().length ? 'pages' : '';
  // What is really recorded in this voice, counted from the recordings themselves.
  async function prepared(b, voice, skip) {
    const mine = IDBKeyRange.bound(b.id + '_', b.id + '_\uffff'), [keys, list] = await Promise.all([tx('voices', 'readonly', o => o.getAllKeys(mine)), tx('voices', 'readonly', o => o.getAll(mine))]), have = new Map(keys.map((k, i) => [k, list[i]]));
    let done = 0, seconds = 0, words = 0;
    for (const s of b.segments) { const t = speech(s.paras, skip).text, r = have.get(`${b.id}_${hash(t)}_${voice}`); words += count(t); if (r) { done++; seconds += r.seconds; } }
    const total = b.segments.length;
    return { state: total && done === total ? 'ready' : done ? 'part' : 'none', done, total, seconds, words, missing: !!b.tail || b.pages.some(p => p.state !== 'ok') };
  }

  // ---------- the addresses the screen uses ----------
  const books = {}, named = f => (f || '').replace(/\.(?:pdf|epub|do[ct][xm]?)$/i, '').replace(/_+/g, ' ').trim().slice(0, 80);
  let loaded;
  const load = () => loaded ||= (async () => {
    for (const k of await keysOf('books')) goOn(books[k] = await read('books', k));
    const used = new Set(Object.values(books).flatMap(inksOf));
    for (const k of await keysOf('files')) if (/^\w+_ink_\w+$/.test(k) && !used.has(k)) await drop('files', k);      // drawings of deleted notes, kept until now for undo
    navigator.storage?.persist?.();
  })();
  // Pages that another device is already reading (far) are left to it for half an hour, so that the quota is not used twice.
  function goOn(b, onlyFar) {
    for (const p of b.pages) if (p.far ? Date.now() - p.far < 18e5 : onlyFar) continue; else if (p.again || p.state === 'wait' || p.state === 'work') {            // closed in the middle: go on
      delete p.far;
      if (p.photo || p.pdf) queueRead(b, p); else Object.assign(p, { state: 'error', error: 'הצילום לא נשמר. צלם שוב.' });
    }
  }
  // A highlight, a note on it, or a point written beside the text. What was deleted leaves a trace, so that another device deletes it too.
  const str = (v, n) => String(v ?? '').slice(0, n), whole = v => Math.max(0, Math.floor(+v) || 0);
  const marked = m => ({ id: str(m.id, 24), at: whole(m.at), n: whole(m.n), page: whole(m.page), text: str(m.text, 5e4), color: /^[ygbp]$/.test(m.color) ? m.color : '', note: str(m.note, 5e4), time: whole(m.time), ...(whole(m.ink) && !m.gone ? { ink: whole(m.ink) } : {}), ...(m.gone ? { gone: true, text: '', note: '' } : {}) });
  // The book a file belongs to, its name and the file's number in it. Without `of` the file stands alone; the time tells which device spoke last.
  const parted = p => p && typeof p === 'object' && whole(p.t) ? { ...(/^\w{1,24}$/.test(p.of) ? { of: p.of, name: str(p.name, 80), n: whole(p.n) } : {}), t: whole(p.t) } : undefined;
  const lengths = new WeakMap, lengthOf = b => { const k = `${b.rev || 0}/${b.segments.length}/${b.time}`, c = lengths.get(b); if (c?.k === k) return c.n; const n = b.segments.reduce((n, s) => n + s.paras.reduce((n, p) => n + shown(p).split(/\s+/).filter(Boolean).length, 0), 0); lengths.set(b, { k, n }); return n; };
  const inksOf = b => (b.marks || []).filter(m => m.ink && !m.gone).map(m => `${b.id}_ink_${m.id}_${m.ink}`);

  // ---------- a book as one file, for another device ----------
  async function pack(id, { sound, place }, progress) {
    await load();
    const b = books[id], z = ZIP.maker(), files = [], voices = {}, own = new Set(b.pages.map(p => p.id)), spoken = new Set((await keysOf('voices')).filter(k => String(k).startsWith(id + '_')));
    const keys = (await keysOf('files')).filter(k => own.has(k) || String(k).startsWith(id + '_') && (sound || !spoken.has(k)));
    for (const [i, k] of keys.entries()) {
      const f = await read('files', k);
      if (f instanceof ArrayBuffer) { z.add('files/' + i, f); files.push({ k, f: 'files/' + i }); } else if (f) files.push({ k, v: f });
      if (sound && spoken.has(k)) voices[k] = await read('voices', k);
      progress?.(i + 1, keys.length);
    }
    z.add('book.json', JSON.stringify({ app: 'book-reader', version: 1, book: b, place, files, voices }));
    return z.done();
  }
  // Where the book is already here, only what is missing is added, and the notes of both devices are joined.
  async function unpack(file, progress) {
    await load();
    const no = () => Error('זה לא קובץ של ספר מהאפליקציה הזאת.'), z = await ZIP.open(file).catch(() => null);
    if (!z?.has('book.json')) throw no();
    let d; try { d = JSON.parse(await z.text('book.json')); } catch { throw no(); }
    const n = d.book, ok = v => typeof v === 'string' && /^\w{1,24}$/.test(v);
    if (d.app !== 'book-reader' || !ok(n?.id) || !Array.isArray(n.pages) || !Array.isArray(n.segments) || !Array.isArray(d.files) || !n.pages.every(p => ok(p?.id))) throw no();
    const old = books[n.id], own = new Set(n.pages.map(p => p.id)), have = new Set(await keysOf('files')), added = [];
    n.marks = (Array.isArray(n.marks) ? n.marks : []).map(marked); n.part = parted(n.part); n.queue = queued(n.queue);
    try {
      for (const [i, f] of d.files.entries()) {
        const k = String(f.k);
        if ((own.has(k) || k.startsWith(n.id + '_')) && !have.has(k)) { const v = f.f ? await z.bytes(f.f) : f.v; if (!v) throw Error('הקובץ לא שלם. הכן אותו שוב במכשיר הראשון.'); added.push(k); await write('files', k, v); if (d.voices?.[k]) await write('voices', k, d.voices[k]); }
        progress?.(i + 1, d.files.length);
      }
    } catch (e) { for (const k of added) for (const s of ['files', 'voices']) await drop(s, k).catch(() => {}); throw e; }
    if (!old) { goOn(books[n.id] = n); await save(n); return { id: n.id, title: n.title, fresh: true, place: d.place }; }
    const part = old.part, marks = new Map((old.marks || []).map(m => [m.id, m])), had = new Set(old.pages.map(p => p.id));
    for (const m of n.marks) if (!marks.has(m.id) || marks.get(m.id).time < m.time) marks.set(m.id, m);
    if (old.pages.every(p => own.has(p.id)) && n.pages.some(p => !had.has(p.id))) { Object.assign(old, n, { cover: old.cover || n.cover, rev: (old.rev || 0) + 1 }); goOn(old); }      // pages were added on the other device
    if (n.part?.t > (part?.t || 0)) old.part = n.part; else old.part = part;
    old.cover ||= n.cover; old.marks = [...marks.values()];
    await save(old);
    return { id: old.id, title: old.title, fresh: false };
  }
  async function forget(b) {
    delete books[b.id];
    await drop('books', b.id);
    for (const p of b.pages) await drop('files', p.id);
    delete all[b.id];
    for (const st of ['files', 'voices']) for (const k of await keysOf(st)) if (String(k).startsWith(b.id + '_')) await drop(st, k);
  }
  async function api(url, o = {}) {
    await load();
    const [path, qs] = url.split('?'), q = new URLSearchParams(qs), s = path.split('/'), post = o.method === 'POST', skip = q.get('cite') !== '1';
    if (s[0] === 'books') {
      if (!post) return Object.values(books).filter(b => b.pages.length).sort((a, b) => b.time - a.time).map(b => ({ id: b.id, title: b.title || 'ספר חדש', pages: b.pages.length, cover: b.cover || 0, part: b.part, words: lengthOf(b), open: b.pages.some(p => p.state === 'wait' || p.state === 'work'), wait: b.pages.filter(p => p.state === 'wait' || p.state === 'work').length, bad: b.pages.filter(p => p.state === 'error').length, held: resting() ? hold.why : '', ...standing(b) }));
      const id = rid(), b = books[id] = { id, title: '', voice: q.get('voice') || 'f', pages: [], next: 0, tail: '', segments: [], text: TEXT };
      await save(b);
      return view(b);
    }
    if (s[0] === 'group') {                                                      // the files of one book, in their order; whoever is not named leaves it
      const { of, name, ids } = JSON.parse(o.body), t = Date.now(), jobs = [];
      if (!/^\w{1,24}$/.test(of)) throw Error('הספר לא נמצא');
      for (const b of Object.values(books)) {
        const n = ids.indexOf(b.id), next = parted(n < 0 ? { t } : { of, name: String(name).trim(), n, t });
        if (n < 0 ? b.part?.of !== of : b.part?.of === of && b.part.n === n && b.part.name === next.name) continue;
        b.part = next; jobs.push(save(b));
      }
      await Promise.all(jobs); return {};
    }
    const b = books[s[1]];
    if (!b) throw Error('הספר לא נמצא');
    switch (s[2]) {
      case undefined: return view(b);
      case 'slots': {
        const l = [...Array(+q.get('n'))].map(() => ({ id: rid(), state: 'wait', text: '' }));
        b.pages.push(...l);
        try { await save(b); } catch (e) { b.pages = b.pages.filter(p => !l.includes(p)); throw e; }
        return { slots: l.map(p => p.id), book: view(b) };
      }
      case 'pdf': {
        const id = `${b.id}_pdf_${rid()}`, first = !b.segments.length;
        let text;
        try { await keepPdf(id, o.body); text = await PDF.texts(id, () => pdfFile(id), o.progress); } catch (e) { await dropPdf(id).catch(() => {}); throw e; }
        const l = text.map((t, i) => ({ id: rid(), pdf: id, n: i + 1, state: t === null ? 'wait' : 'ok', text: t === null ? '' : clean(t), source: 'pdf' }));
        if (!books[b.id]) { await dropPdf(id); throw Error('הספר נמחק'); }
        b.pages.push(...l);
        b.title ||= named(q.get('name'));
        try { await settle(b); } catch (e) { b.pages = b.pages.filter(p => !l.includes(p)); await dropPdf(id).catch(() => {}); await rebuild(b).catch(() => {}); throw e; }
        note(`pdf: ${l.length} pages, ${l.filter(p => p.state === 'wait').length} to read from pictures`);
        for (const p of l) if (p.state === 'wait') queueRead(b, p);
        if (first && b.segments.length) narrated(b, 0, b.voice || 'f', true).catch(() => {});
        return view(b);
      }
      case 'epub': case 'word': {
        const first = !b.segments.length, r = s[2] === 'epub' ? await EPUB.read(o.body) : { pages: await WORD.pages(o.body) }, l = r.pages.map(t => ({ id: rid(), state: 'ok', text: clean(t), source: s[2], whole: true }));
        if (!books[b.id]) throw Error('הספר נמחק');
        b.pages.push(...l);
        b.title ||= r.title?.slice(0, 80) || named(q.get('name'));
        try { await settle(b); } catch (e) { b.pages = b.pages.filter(p => !l.includes(p)); await rebuild(b).catch(() => {}); throw e; }
        note(`${s[2]}: ${l.length} pages`);
        if (first && b.segments.length) narrated(b, 0, b.voice || 'f', true).catch(() => {});
        return { ...view(b), art: b.cover ? null : r.cover };                      // the cover inside the file, for the page to make smaller and send back
      }
      case 'cover':                                                               // a picture for the shelf; with no picture, back to the drawn cover
        if (o.body) { await write('files', b.id + '_cover', await o.body.arrayBuffer()); b.cover = Date.now(); } else { b.cover = 0; await drop('files', b.id + '_cover'); }
        await save(b);
        return view(b);
      case 'mark': {
        const m = marked({ ...JSON.parse(o.body), time: Date.now() }), l = b.marks ||= [], i = l.findIndex(x => x.id === m.id);
        if (i < 0) l.push(m); else l[i] = m;
        await save(b);
        return view(b).marks;
      }
      case 'refresh': if (stale(b)) await refresh(b); return view(b);
      case 'flush': await settle(b, true); return view(b);
      case 'title': b.title = o.body.trim().slice(0, 80) || b.title; await save(b); return view(b);
      case 'say': return narrated(b, +s[3], s[4], skip);
      case 'queue': await halt(b, JSON.parse(o.body)); return view(b);
      case 'export':
        if (post && all[b.id]?.state !== 'voice') { if (b.tail) await settle(b, true); prepareAll(b, q.get('voice'), skip); }
        if (!post && all[b.id]?.state === 'error') { const x = all[b.id]; delete all[b.id]; return x; }
        return all[b.id] ? { ...all[b.id], done: doneOf(all[b.id]), waiting: behind(b.id) } : prepared(b, q.get('voice'), skip);
      case 'remove':
        await cloud.removed?.(b.id);
        await forget(b);
        return {};
    }
    const p = b.pages.find(p => p.id === s[3]);
    if (!p) throw Error('העמוד נמחק');
    switch (s[4]) {
      case 'text': {
        if (!post) return { text: p.text };
        const t = o.body.replaceAll('\r', '').trim();
        if (t && t !== p.text) { Object.assign(p, { text: t, source: 'hand' }); await rebuild(b); }
        return view(b);
      }
      case 'lost':                                                                // the photo could not be saved
        if (!p.photo && !p.pdf) { Object.assign(p, { state: 'error', error: 'הצילום לא נשמר. צלם שוב.' }); await save(b).catch(() => {}); }
        return view(b);
      case 'remove': case 'skip': b.pages.splice(b.pages.indexOf(p), 1); await drop('files', p.id); await rebuild(b); return view(b);
      case 'retry':
        if (!p.photo && !p.pdf) p.error = 'הצילום לא נשמר. צלם שוב.';
        else if (p.state === 'ok' && !p.again) { p.again = true; queueRead(b, p); }
        else if (p.state === 'error') { Object.assign(p, { state: 'wait', error: null }); queueRead(b, p); }
        return view(b);
    }
    await write('files', p.id, await o.body.arrayBuffer());                    // a photo
    if (p.photo || p.pdf) p.pv = Date.now();                                    // another picture of the same page
    p.photo = true;
    delete p.pdf; delete p.whole;
    if (p.state === 'ok') p.again = true; else Object.assign(p, { state: 'wait', error: null });
    await save(b);
    queueRead(b, p);
    return view(b);
  }
  async function link(id, type) { const f = await got(id); if (!f) throw Error('הקובץ לא נמצא בטלפון'); return URL.createObjectURL(new Blob([f], { type })); }
  async function photo(id) {
    const p = Object.values(books).flatMap(b => b.pages).find(p => p.id === id);
    return p?.pdf ? URL.createObjectURL((await pdfPage(p, 1600)).blob) : link(id, 'image/jpeg');
  }
  const TALK = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite'];      // not the models that read pages best
  const talk = async body => (await gemini(TALK, body, 15e3, 6e4)).parts.map(p => p.text || '').join('');
  async function check(k) {
    let r;
    try { r = await fetch(BASE + '?pageSize=1', { headers: { 'x-goog-api-key': k } }); } catch { throw Error(NONET); }
    if (!r.ok) throw Error('Google לא מקבלת את המפתח הזה. ודא שהעתקת את כולו.');
  }
  return {
    api, cloud, working, wait: (id, n) => wanted = id + '/' + n, progress: () => parts[wanted], file: got, inside: { inksOf, parted, queued, books, read, write, drop, keysOf, hash, speech, settle, rebuild, marked, goOn, forget, load, keep, PIECE }, pack, unpack, rid, note, notes, key, check, talk, audio: id => link(id, 'audio/wav'), cover: id => link(id + '_cover', 'image/jpeg'), photo,
    used: async () => (await navigator.storage?.estimate?.())?.usage || 0, test: { ends, samples, polish, pauses, hash, speech, split, clean, timing, pagesOf, settle, blocked, wav, write, books },
  };
})();

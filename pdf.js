// Whole PDF files, opened on the phone itself with Mozilla's pdf.js (the pdf folder, version 6.5.438).
// A page that holds real text gives it at once; a scanned page is turned into a picture and read like a photo.
const PDF = (() => {
  let lib, last = {};
  Promise.withResolvers ||= function () { let resolve, reject; const promise = new this((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };      // iPhones before iOS 17.4
  const within = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(Error('הקובץ לא הגיב בזמן. סגור את האפליקציה, פתח שוב ונסה.')), ms); })]).finally(() => clearTimeout(t)); };
  const load = () => lib ||= import('./pdf/pdf.min.js').then(l => { l.GlobalWorkerOptions.workerSrc = new URL('pdf/worker.js', document.baseURI).href; return l; }).catch(e => { lib = null; throw Error('רכיב ה-PDF לא נטען. נסה שוב.', { cause: e }); });
  // source: { size, read(from, to) }. A large file is read piece by piece, because a phone closes a page that holds all of it in memory.
  async function parse(source) {
    const l = await load(), o = { wasmUrl: new URL('pdf/', document.baseURI).href, verbosity: 0 };
    let broken;
    if (source.size < 6e6) o.data = await source.read(0, source.size);
    else {
      const range = new l.PDFDataRangeTransport(source.size, await source.read(0, 65536));
      broken = new Promise((_, no) => { range.requestDataRange = (a, b) => source.read(a, Math.min(b, source.size)).then(u => range.onDataRange(a, u), no); });
      broken.catch(() => {});
      Object.assign(o, { range, rangeChunkSize: 262144, disableAutoFetch: true, disableStream: true });
    }
    const task = l.getDocument(o);
    try { return await within(broken ? Promise.race([task.promise, broken]) : task.promise, 6e4); }
    catch (e) { task.destroy().catch(() => {}); throw Error(e.name === 'PasswordException' ? 'הקובץ מוגן בסיסמה, ואי אפשר לפתוח אותו כאן.' : e.name === 'InvalidPDFException' ? 'הקובץ לא נפתח. אולי הוא פגום או שאינו PDF.' : 'ה-PDF לא נפתח באפליקציה. אפשר לספר על זה לגנן (הנבט למעלה).', { cause: e }); }
  }
  // One open file at a time: a scanned book is large.
  function open(id, source) {
    if (last.id !== id) { const old = last.doc; last = { id, doc: source().then(parse) }; last.doc.catch(() => { if (last.id === id) last = {}; }); old?.then(d => d.loadingTask.destroy()).catch(() => {}); }
    return last.doc;
  }
  async function picture(doc, n, max = 2600) {
    const page = await doc.getPage(n), v = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: Math.min(6, max / Math.max(v.width, v.height)) }), canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport, intent: 'print' }).promise;             // 'display' draws only when the screen does, and stands still on a locked phone
    page.cleanup();
    const s = document.createElement('canvas'), g = s.getContext('2d', { willReadFrequently: true });
    s.width = 200; s.height = 280; g.drawImage(canvas, 0, 0, 200, 280);
    const d = g.getImageData(0, 0, 200, 280).data;
    let lo = 255, hi = 0;
    for (let i = 0; i < d.length; i += 4) { const y = (d[i] + d[i + 1] + d[i + 2]) / 3; if (y < lo) lo = y; if (y > hi) hi = y; }
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', .88));
    canvas.width = canvas.height = 0;                                            // Safari frees canvas memory only this way
    return { blob, blank: hi - lo < 12 };
  }

  // ---------- the text inside the file ----------
  const he = t => (t.match(/[א-ת]/g) || []).length, la = t => (t.match(/[A-Za-z\u00c0-\u024f]/g) || []).length;
  const plain = t => t.replace(/[\ufb00-\ufb4f]/g, c => c.normalize('NFKC')).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u00ad\u0000-\u0008]/g, '').replace(/[\u00a0\t\u2000-\u200a]/g, ' ');
  function linesOf(items) {                                                      // the file's own order, which goes column by column
    const out = [];
    for (const i of items) {
      if (!i.str?.trim() || Math.abs(i.transform[1]) > Math.abs(i.transform[0])) continue;       // empty, or printed sideways
      const size = Math.hypot(i.transform[2], i.transform[3]) || i.height, o = { t: plain(i.str), x: i.transform[4], y: i.transform[5], w: i.width, size, f: i.fontName }, l = out.at(-1);
      if (l && Math.abs(l.y - o.y) < .55 * Math.max(l.size, size)) { l.items.push(o); if (size > l.size) { l.size = size; l.y = o.y; } } else out.push({ y: o.y, size, items: [o] });
    }
    return out;
  }
  function join(l, hebrew) {
    const big = l.items.filter(i => !(i.size < .8 * l.size && /^[\d*†‡,\s]+$/.test(i.t)));       // footnote marks
    const raw = big.map(i => i.t).join(' '), rtl = he(raw) > 0 && (hebrew || he(raw) > la(raw));
    let s = big.sort((a, b) => a.x - b.x);
    if (rtl) {                                                                   // right to left, but each run of English or numbers stays left to right
      const r = s.reverse(), ltr = i => !he(i.t) && /[A-Za-z\d]/.test(i.t), neutral = i => !he(i.t) && !ltr(i);
      s = [];
      for (let i = 0; i < r.length;) {
        if (!ltr(r[i])) { s.push(r[i++]); continue; }
        let j = i + 1, end = i + 1;
        while (j < r.length && (ltr(r[j]) || neutral(r[j]))) { if (ltr(r[j])) end = j + 1; j++; }
        s.push(...r.slice(i, end).reverse()); i = end;
      }
    }
    let t = '', wide = 0, p;
    for (const i of s) {
      if (p) {
        const gap = Math.max(i.x - (p.x + p.w), p.x - (i.x + i.w));
        if (gap > .17 * l.size) t += ' ';
        if (gap > 2.5 * l.size) wide = 1;
      }
      t += i.t; p = i;
    }
    const x0 = Math.min(...l.items.map(i => i.x)), x1 = Math.max(...l.items.map(i => i.x + i.w));
    return { t: t.replace(/\s+/g, ' ').replace(/ ([.,;:!?])(?=\s|$)/g, '$1').trim(), y: l.y, size: l.size, rtl, wide, from: rtl ? -x1 : x0, to: rtl ? -x0 : x1 };
  }
  // Text whose letters came out scrambled is worse than reading the page from its picture.
  function sound(t) {
    const words = t.split(/\s+/).filter(Boolean), letters = he(t) + la(t), solid = t.replace(/\s/g, '').length;
    if (!letters) return false;
    if (/[\ue000-\uf8ff\ufffd]/.test(t) || (t.match(/[^\p{L}\p{M}\p{N}\p{P}\p{S}\s]/gu) || []).length > 3) return false;
    if (letters > 80 && (letters / solid < .6 || solid / words.length > 11 || solid / words.length < 2.4)) return false;
    const wrong = (t.match(/[ךםןףץ](?=[א-ת])/g) || []).length, right = (t.match(/[ךםןףץ](?![א-ת])/g) || []).length;
    return wrong <= 2 + .1 * right;
  }
  const mostly = (list, f) => { const m = new Map; for (const l of list) { const k = f(l); m.set(k, (m.get(k) || 0) + l.t.length); } return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] || 0; };
  const edge = t => t.replace(/[\d\s.,|·•\-–—]+/g, '');
  // A word cut at the end of a line. "self-" + "report" keeps its hyphen when the file writes it so elsewhere, or before a capital or after a number.
  function glue(a, b, compound) {
    const m = a.match(/([A-Za-z\d]+)[-‐]$/), n = b.match(/^[A-Za-z\d]+/);
    if (!m || !n) return a + ' ' + b;
    if (/\d$/.test(m[1]) || /^[A-Z\d]/.test(n[0])) return a + b;
    const real = n[0] === 'based' || (/^cross$/i.test(m[1]) && n[0] === 'sectional') || (m[1].length > 3 && /^(?:corrected|oriented|focused|directed)$/.test(n[0]));
    return (real || compound.has((m[1] + '-' + n[0]).toLowerCase()) ? a : a.slice(0, -1)) + b;
  }
  // Some publishers' symbol fonts store "=" as "0": a font that never holds another digit or a letter.
  function equals(raw) {
    const fonts = new Map;
    for (const i of raw.flat().flatMap(l => l.items)) { const f = fonts.get(i.f) || fonts.set(i.f, { n: 0, other: false }).get(i.f); if (/[1-9\p{L}]/u.test(i.t)) f.other = true; if (i.t.trim() === '0') f.n++; }
    for (const i of raw.flat().flatMap(l => l.items)) { const f = fonts.get(i.f); if (f.n >= 3 && !f.other && i.t.trim() === '0') i.t = i.t.replace('0', '='); }
  }
  // Small print that is not part of the running text: tables and captions, and notes about the authors under a column that was already read.
  const CAPTION = /^(?:Table|Fig(?:ure|\.)?|טבלה|לוח|תרשים|איור|גרף)\s*\d+/i, STOP = /[.!?:;]["”״'’)\]]*$/;
  function asides(lines, body) {
    const tiny = l => l.size < .9 * body, out = new Set;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i], p = lines[i - 1], q = lines[i - 2], caption = CAPTION.test(l.t) && l.size < 1.15 * body && (tiny(l) || (lines[i + 1] && tiny(lines[i + 1])));
      if (!caption && (!tiny(l) || (p && tiny(p) && !out.has(p)))) continue;
      let end = i + 1;
      while (end < lines.length && tiny(lines[end])) end++;
      const run = lines.slice(i, end), inset = p && Math.min(...run.map(x => x.from)) > p.from + .7 * body;
      const over = lines.slice(0, i).filter(x => !tiny(x) && x.size < 1.15 * body && x.y > l.y && Math.abs(x.from - l.from) < 3 * body);
      const back = p && !tiny(p) && l.to <= p.from && over.length > 2;          // under a column that was already read
      const full = p && q && !tiny(p) && !tiny(q) && p.size < 1.15 * body && Math.abs(p.from - q.from) < 3 * body && q.y > p.y && q.y - p.y < 2 * body && p.to > q.to - 4 * body
        && (l.y > p.y || p.y - l.y > 1.25 * (q.y - p.y)) && over.length > 2 && p.t.length > 35 && !/^[A-Z]/.test(lines[end]?.t || '');      // the text goes on after it in the middle of a sentence
      const legal = run.length <= 6 && tiny(l) && /^(?:published online|received\b.*\d{4}|accepted\b.*\d{4}|©|copyright\b|(?:https?:\/\/)?(?:dx\.)?doi\b)/i.test(l.t);
      if (legal || caption || back || (full && !STOP.test(p.t) && !inset)) run.forEach(x => out.add(x));      // the last: it cuts a sentence in the middle
      i = end - 1;
    }
    return lines.filter(l => !out.has(l));
  }
  // The list of sources at the end is not read. It ends where a page stops looking like one.
  const SOURCES = /^(?:\d+\.?\s*)?(?:references|bibliography|works cited|literature cited|מקורות|רשימת (?:ה)?מקורות|ביבליוגרפיה|רשימה ביבליוגרפית|ס\s?פ\s?ר\s?ו\s?ת)\s*:?$/i;
  function unsourced(pages, body) {
    let on = false;
    return pages.map(lines => {
      const at = lines.findIndex(l => SOURCES.test(l.t)), from = on ? 0 : at;
      if (from < 0) return lines;
      const next = lines.findIndex((l, i) => i > from && ((l.size > 1.15 * body && l.t.length > 2) || /^(?:appendix|נספח)/i.test(l.t)) && !SOURCES.test(l.t)), list = lines.slice(from, next < 0 ? undefined : next);
      const years = list.filter(l => /(?:^|\D)(?:1[89]|20)\d\d(?!\d)/.test(l.t)).length;
      on = years * 8 >= list.length && years > 0;
      if (!on) return lines;
      if (next >= 0) on = false;
      return [...lines.slice(0, from), ...(next < 0 ? [] : lines.slice(next))];
    });
  }
  // The page that ResearchGate, JSTOR and publishers put before an article.
  const cover = lines => { const t = lines.map(l => l.t).join(' '); return t.split(' ').length < 400 && /researchgate\.net\/publication|JSTOR is a not-for-profit|use of the JSTOR archive|Full Terms & Conditions of access and use can be found/i.test(t); };
  function build(lines, body, repeated, compound) {
    const byY = [...lines].sort((a, b) => b.y - a.y), out = new Set;
    for (const l of [...byY.slice(0, 2), ...byY.slice(-2)]) { const k = edge(l.t); if (l.size < 1.15 * body && (/^[ivxl]*$/i.test(k) || repeated.has(k))) out.add(l); }
    lines = lines.filter(l => !out.has(l));
    lines = asides(lines, body);
    let small = lines.length;
    while (small && lines[small - 1].size < .9 * body) small--;
    const mark = lines.findIndex((l, i) => i >= small && /^(?:\d{1,3}(?![\d,–-])|[*†‡])[.)]?\s*[^\s\d]/.test(l.t));
    if (mark > 0) lines = lines.slice(0, mark);                                 // footnotes: small print at the foot, from the first numbered line
    const gaps = lines.slice(1).map((l, i) => lines[i].y - l.y).filter(g => g > 0).sort((a, b) => a - b), lead = gaps[Math.floor(gaps.length / 2)] || 1.5 * body, paras = [];
    lines.forEach((l, i) => {
      const p = lines[i - 1], n = lines[i + 1], head = l.size > 1.15 * body && l.t.length > 2 && l.t.split(' ').length <= 20, was = paras.at(-1), gap = p ? p.y - l.y : 0;
      const inset = (a, b) => a && b && Math.abs(a.size - b.size) < 1 ? a.from - b.from : 0;
      const fresh = !p || head !== was.head || (head ? Math.abs(p.size - l.size) > 1 || gap > 2 * l.size : gap > 1.4 * lead
        || (inset(l, p) > .7 * body && (!n || n.y > l.y || inset(l, n) > .7 * body)) || (/[.!?:]["”״'’)\]]*$/.test(p.t) && p.to < Math.max(...lines.slice(Math.max(0, i - 8), i + 8).filter(q => Math.abs(q.from - p.from) < 4 * body).map(q => q.to)) - 6 * body));
      if (fresh) paras.push({ head, t: l.t }); else was.t = glue(was.t, l.t, compound);
    });
    return paras.map(p => (p.head ? '# ' : '') + p.t).join('\n\n');
  }
  // Is this page a picture of a page, with text hidden behind it by some scanning app?
  async function scanned(page, OPS) {
    const { fnArray, argsArray } = await page.getOperatorList(), v = page.view, whole = (v[2] - v[0]) * (v[3] - v[1]), stack = [];
    let m = [1, 0, 0, 1, 0, 0], most = 0;
    const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], 0, 0];
    fnArray.forEach((f, i) => {
      if (f === OPS.save) stack.push(m); else if (f === OPS.restore) m = stack.pop() || m;
      else if (f === OPS.transform) m = mul(m, argsArray[i]);
      else if (f === OPS.paintFormXObjectBegin) { stack.push(m); if (argsArray[i]?.[0]) m = mul(m, argsArray[i][0]); } else if (f === OPS.paintFormXObjectEnd) m = stack.pop() || m;
      else if (f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject || f === OPS.paintImageMaskXObject) most = Math.max(most, Math.abs(m[0] * m[3] - m[1] * m[2]) / whole);
    });
    return most > .7;
  }
  // Every page's text, or null where the page has to be read from its picture.
  async function texts(doc, progress) {
    const { OPS } = await load(), raw = [], withText = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), items = (await page.getTextContent()).items;
      raw.push(linesOf(items));
      if (raw.at(-1).length) withText.push(n);
      page.cleanup();
      progress?.(n, doc.numPages);
    }
    const sample = [...new Set([.2, .5, .8].map(q => withText[Math.floor(q * withText.length)]).filter(Boolean))];
    let pictures = 0;
    for (const n of sample) { const page = await doc.getPage(n); pictures += await scanned(page, OPS); page.cleanup(); }
    if (pictures * 2 > sample.length) return raw.map(() => null);
    equals(raw);
    const everything = raw.flat().flatMap(l => l.items.map(i => i.t)).join(' '), hebrew = he(everything) > la(everything), pages = raw.map(p => p.map(l => join(l, hebrew)).filter(l => l.t));
    const body = mostly(pages.flat(), l => Math.round(l.size * 2) / 2), seen = new Map;
    for (const p of pages) { const y = [...p].sort((a, b) => b.y - a.y); for (const k of new Set([...y.slice(0, 2), ...y.slice(-2)].map(l => edge(l.t)))) if (k) seen.set(k, (seen.get(k) || 0) + 1); }
    const repeated = new Set([...seen].filter(([, n]) => n >= 3).map(([k]) => k));
    const compound = new Set(pages.flat().flatMap(l => l.t.toLowerCase().match(/[a-z\d]+-[a-z\d]+/g) || [])), told = unsourced(pages, body);
    return pages.map((p, n) => !n && cover(p) ? '' : p.length && sound(p.map(l => l.t).join(' ')) && !(p.length > 6 && p.filter(l => l.wide).length > .4 * p.length) ? build(told[n], body, repeated, compound) : null);
  }
  // One job at a time, so that no file is closed while a page of it is being drawn.
  let chain = Promise.resolve();
  const alone = f => { const p = chain.then(f); chain = p.catch(() => {}); return p; };
  return { plain, SOURCES, texts: (id, source, progress) => alone(async () => texts(await open(id, source), progress)), picture: (id, source, n, max) => alone(async () => within(picture(await open(id, source), n, max), 6e4)) };
})();

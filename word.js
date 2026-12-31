// Word files, opened on the phone itself: .docx (a zip of XML files) and the older .doc. Only the running text is taken.
const WORD = (() => {
  const BAD = 'הקובץ לא נפתח. אולי הוא פגום או שאינו קובץ Word.', LOCKED = 'הקובץ מוגן בסיסמה, ואי אפשר לפתוח אותו כאן.', EMPTY = 'לא נמצא טקסט בקובץ. אם יש בו רק תמונות של עמודים, שמור אותו כ-PDF והוסף שוב.';
  const count = t => t.split(/\s+/).filter(Boolean).length, END = /[.!?:…]["”״'’)\]]*$/;

  // ---------- .docx ----------
  async function unzip(file) {
    const from = Math.max(0, file.size - 65557), end = new DataView(await file.slice(from).arrayBuffer());
    let e = end.byteLength - 22;
    while (e >= 0 && end.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw Error(BAD);
    const at = end.getUint32(e + 16, true), dir = new DataView(await file.slice(at, at + end.getUint32(e + 12, true)).arrayBuffer()), files = new Map;
    for (let i = 0; i + 46 <= dir.byteLength && dir.getUint32(i, true) === 0x02014b50;) {
      const n = dir.getUint16(i + 28, true);
      files.set(new TextDecoder().decode(new Uint8Array(dir.buffer, i + 46, n)), { method: dir.getUint16(i + 10, true), size: dir.getUint32(i + 20, true), at: dir.getUint32(i + 42, true) });
      i += 46 + n + dir.getUint16(i + 30, true) + dir.getUint16(i + 32, true);
    }
    return async name => {                                                       // one XML file, or null
      const f = files.get(name);
      if (!f) return null;
      const h = new DataView(await file.slice(f.at, f.at + 30).arrayBuffer()), s = f.at + 30 + h.getUint16(26, true) + h.getUint16(28, true), raw = file.slice(s, s + f.size);
      const text = await new Response(f.method ? raw.stream().pipeThrough(new DecompressionStream('deflate-raw')) : raw).text(), xml = new DOMParser().parseFromString(text, 'application/xml');
      if (xml.getElementsByTagName('parsererror').length) throw Error(BAD);
      return xml;
    };
  }
  const kid = (e, ...path) => path.reduce((x, n) => x && [...x.children].find(c => c.localName === n), e);
  const attr = (e, n) => e && [...e.attributes].find(a => a.localName === n)?.value;
  const on = e => !!e && !/^(?:0|false|off)$/.test(attr(e, 'val') || '');
  const all = (e, n) => [...e.getElementsByTagNameNS('*', n)];
  async function docx(file) {
    const open = await unzip(file), rels = await open('_rels/.rels');
    const main = rels && attr(all(rels, 'Relationship').find(r => /\/officeDocument$/.test(attr(r, 'Type'))), 'Target')?.replace(/^\//, '') || 'word/document.xml';
    const doc = await open(main), body = doc && kid(doc.documentElement, 'body');
    if (!body) throw Error(BAD);
    const styles = new Map, sheet = await open(main.replace(/[^/]*$/, 'styles.xml')).catch(() => null);
    if (sheet) for (const s of all(sheet, 'style')) styles.set(attr(s, 'styleId'), { name: (attr(kid(s, 'name'), 'val') || '').toLowerCase(), based: attr(kid(s, 'basedOn'), 'val'), level: attr(kid(s, 'pPr', 'outlineLvl'), 'val') });
    const rendered = all(doc, 'lastRenderedPageBreak').length > 0, out = [];      // where Word itself last turned the page
    function kindOf(pr) {
      let level = attr(kid(pr, 'outlineLvl'), 'val');
      for (let id = attr(kid(pr, 'pStyle'), 'val'), n = 0; id && n < 12; n++) {
        const s = styles.get(id);
        if (!s) break;
        if (/^toc \d/.test(s.name)) return 'toc';
        level ??= s.level ?? (/^(?:heading \d|title$)/.test(s.name) ? '0' : undefined);
        id = s.based;
      }
      return level !== undefined && +level < 9 ? 'head' : '';
    }
    function para(p, out) {
      const pr = kid(p, 'pPr'), kind = kindOf(pr), boxes = [];
      let t = '', before = 0, after = 0;
      const turn = () => { if (t.trim()) after++; else before++; };
      if (!rendered && on(kid(pr, 'pageBreakBefore'))) turn();
      (function walk(e) {
        for (const c of e.children) switch (c.localName) {
          case 't': t += c.textContent; break;
          case 'tab': case 'ptab': t += ' '; break;
          case 'noBreakHyphen': t += '-'; break;
          case 'lastRenderedPageBreak': turn(); break;
          case 'br': case 'cr':
            if (attr(c, 'type') === 'page') { if (!rendered) turn(); t += ' '; } else t += END.test(t.trim()) && kind !== 'head' ? '\n' : ' ';
            break;
          case 'r': if (!on(kid(c, 'rPr', 'vanish'))) walk(c); break;
          case 'AlternateContent': { const x = kid(c, 'Choice') || kid(c, 'Fallback'); if (x) walk(x); break; }      // the same thing, written twice for old versions
          case 'txbxContent': boxes.push(c); break;
          case 'pPr': case 'rPr': case 'del': case 'moveFrom': case 'instrText': case 'delText': case 'rt': break;      // settings, and text that was deleted
          default: walk(c);
        }
      })(p);
      while (before--) out.push({ turn: 1 });
      if (kind !== 'toc') out.push({ t, head: kind === 'head' });
      for (const b of boxes) blocks(b, out);
      while (after--) out.push({ turn: 1 });
    }
    function blocks(e, out) {
      for (const c of e.children) switch (c.localName) {
        case 'p': para(c, out); break;
        case 'tbl': { const cells = []; for (const r of c.children) blocks(r, cells); out.push(...table(cells)); break; }
        case 'sdt': if (!all(c, 'docPartGallery').some(g => /table of contents/i.test(attr(g, 'val')))) blocks(kid(c, 'sdtContent') || c, out); break;
        case 'del': case 'moveFrom': case 'sectPr': case 'tblPr': case 'trPr': case 'tcPr': break;
        case 'AlternateContent': { const x = kid(c, 'Choice') || kid(c, 'Fallback'); if (x) blocks(x, out); break; }
        default: blocks(c, out);
      }
    }
    blocks(body, out);
    return { list: out, rendered };
  }

  // ---------- .doc: a small file system inside the file, and a list of the pieces of text ----------
  function doc(buffer) {
    const v = new DataView(buffer), u = new Uint8Array(buffer), u32 = i => v.getUint32(i, true), big = 1 << v.getUint16(30, true), small = 1 << v.getUint16(32, true), pos = s => (s + 1) * big;
    const next = [], tables = [];
    for (let i = 0; i < 109; i++) tables.push(u32(76 + 4 * i));
    for (let s = u32(68), n = u32(72); n-- > 0 && s < 0xfffffffa; s = u32(pos(s) + big - 4)) for (let i = 0; i < big / 4 - 1; i++) tables.push(u32(pos(s) + 4 * i));
    for (const s of tables) if (s < 0xfffffffa) for (let i = 0; i < big; i += 4) next.push(pos(s) + i + 4 <= u.length ? u32(pos(s) + i) : 0xffffffff);
    const chain = (s, to) => { const l = []; for (; s < to.length && l.length < to.length; s = to[s]) l.push(s); return l; };
    const gather = (l, size, from) => { const o = new Uint8Array(l.length * size); l.forEach((s, i) => o.set(from(s), i * size)); return o; };
    const stream = s => gather(chain(s, next), big, s => u.subarray(pos(s), pos(s) + big));
    const dir = stream(u32(48)), dv = new DataView(dir.buffer), entries = new Map;
    for (let i = 0; i + 128 <= dir.length; i += 128) { const n = dv.getUint16(i + 64, true); if (n > 2 && n <= 64) entries.set(new TextDecoder('utf-16le').decode(dir.subarray(i, i + n - 2)), { root: dir[i + 66] === 5, start: dv.getUint32(i + 116, true), size: dv.getUint32(i + 120, true) }); }
    let mini, miniTable;
    const get = name => {
      const f = entries.get(name);
      if (!f) return null;
      if (f.size >= u32(56)) return stream(f.start).slice(0, f.size);
      mini ||= stream([...entries.values()].find(x => x.root).start);
      miniTable ||= new Uint32Array(stream(u32(60)).buffer);
      return gather(chain(f.start, miniTable), small, s => mini.subarray(s * small, (s + 1) * small)).slice(0, f.size);
    };
    if (entries.has('EncryptedPackage')) throw Error(LOCKED);
    const w = get('WordDocument');
    if (!w) throw Error(BAD);
    const wv = new DataView(w.buffer), flags = wv.getUint16(10, true);
    if (flags & 0x100) throw Error(LOCKED);
    if (wv.getUint16(2, true) < 0xc1) throw Error('הקובץ נשמר בגרסה ישנה מאוד של Word. שמור אותו כ-docx או כ-PDF והוסף שוב.');
    const t = get(flags & 0x200 ? '1Table' : '0Table'), tv = new DataView(t.buffer), latin = new TextDecoder('windows-1252'), wide = new TextDecoder('utf-16le');
    let i = wv.getUint32(0x1a2, true), s = '';
    while (t[i] === 1) i += 3 + tv.getUint16(i + 1, true);
    if (t[i] !== 2) throw Error(BAD);
    const n = (tv.getUint32(i + 1, true) - 4) / 12;
    i += 5;
    for (let k = 0; k < n; k++) {
      const len = tv.getUint32(i + 4 * k + 4, true) - tv.getUint32(i + 4 * k, true), fc = tv.getUint32(i + 4 * (n + 1) + 8 * k + 2, true), at = fc & 0x3fffffff;
      s += fc & 0x40000000 ? latin.decode(w.subarray(at / 2, at / 2 + len)) : wide.decode(w.subarray(at, at + 2 * len));
    }
    s = s.slice(0, wv.getUint32(0x4c, true));                                     // after the running text come footnotes and page headers
    let depth = [], text = '';
    for (const c of s) { if (c === '\x13') depth.push(1); else if (c === '\x14') depth[depth.length - 1] = 0; else if (c === '\x15') depth.pop(); else if (!depth.includes(1)) text += c; }      // a link's address, not its words
    const out = [];
    let cells = [];
    for (const [, t, end] of text.matchAll(/([^\r\x07\x0c]*)([\r\x07\x0c]|$)/g)) {
      const o = { t: t.replace(/\x1e/g, '-').replace(/\x0b/g, ' ').replace(/[\x00-\x08\x0e-\x1f]/g, '') };
      if (end === '\x07') { cells.push(o); continue; }
      if (cells.length) { out.push(...table(cells)); cells = []; }
      out.push(o);
      if (end === '\x0c') out.push({ turn: 1 });
    }
    return { list: [...out, ...table(cells)], rendered: false };
  }

  // ---------- both ----------
  // A table of numbers is not read, as in PDF files; a table of words is read cell by cell.
  function table(cells) {
    const full = cells.filter(c => c.t?.trim()), numbers = full.filter(c => /\d/.test(c.t) && (c.t.match(/\p{L}/gu) || []).length < 3);
    return numbers.length * 3 > full.length ? cells.filter(c => c.turn) : cells;
  }
  // The list of sources at the end is not read, as in PDF files.
  function unsourced(list) {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].t && PDF.SOURCES.test(list[i].t)) {
        let end = i + 1;
        while (end < list.length && !list[end].head && !/^(?:appendix|נספח)/i.test(list[end].t || '')) end++;
        const l = list.slice(i + 1, end).filter(x => x.t);
        if (l.length && l.filter(x => /(?:^|\D)(?:1[89]|20)\d\d(?!\d)/.test(x.t)).length * 2 >= l.length) { out.push(...list.slice(i, end).filter(x => x.turn)); i = end - 1; continue; }
      }
      out.push(list[i]);
    }
    return out;
  }
  // The text of each page. A Word file does not always say where its pages end; then they are cut between paragraphs.
  async function pages(file) {
    const head = new DataView(await file.slice(0, 8).arrayBuffer()), kind = head.byteLength > 7 ? head.getUint32(0) : 0;
    let r;
    try {
      if (kind === 0x504b0304) r = await docx(file); else if (kind === 0xd0cf11e0) r = doc(await file.arrayBuffer()); else throw Error(/\.gdoc$/i.test(file.name || '') ? 'זה רק קיצור למסמך Google Docs. ב-Google Docs בחר "שיתוף וייצוא", שמור כ-Word והוסף את הקובץ ששמרת.' : BAD);
    } catch (e) { throw /[א-ת]/.test(e.message) ? e : Error(BAD, { cause: e }); }
    const list = unsourced(r.list.map(x => x.turn ? x : { head: x.head, t: PDF.plain(x.t).replace(/ *\n */g, '\n').replace(/ {2,}/g, ' ').trim() }).filter(x => x.turn || x.t)), out = [[]], most = r.rendered ? 900 : 350;
    let n = 0;
    for (const x of list) {
      if (x.turn) { out.push([]); n = 0; continue; }
      const w = count(x.t);
      if (n && n + w > most) { const l = out.at(-1), carry = l.length > 1 && l.at(-1).head ? [l.pop()] : []; out.push(carry); n = 0; }      // a title goes with what follows it
      out.at(-1).push(x); n += w;
    }
    const text = out.map(l => l.map(x => x.head && count(x.t) <= 25 ? '# ' + x.t.replace(/\n/g, ' ') : x.t).join('\n\n'));
    while (text.length && !text.at(-1)) text.pop();
    if (!text.length) throw Error(EMPTY);
    return r.rendered ? text : text.filter(Boolean);
  }
  return { pages };
})();

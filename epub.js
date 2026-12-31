// EPUB books, opened on the phone itself: a zip file of web pages, with their order, a table of contents and a cover. Only the running text is taken.
const EPUB = (() => {
  const BAD = 'הקובץ לא נפתח. אולי הוא פגום או שאינו קובץ EPUB.', EMPTY = 'לא נמצא טקסט בקובץ. ייתכן שיש בו רק תמונות של עמודים.';
  const LOCKED = 'הספר נעול בהגנת העתקה של החנות שממנה נקנה, ואי אפשר לפתוח אותו כאן. הוא נפתח רק באפליקציה של החנות.';
  const BLOCK = new Set('address article aside blockquote body caption center dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main ol p pre section summary table tbody td tfoot th thead tr ul'.split(' '));
  const NEVER = new Set('audio button canvas embed head iframe img input math nav noscript object rp rt script select style svg template textarea video'.split(' '));
  const END = /[.!?:…]["”״'’)\]]*$/, NOTE = /^[[(]?(?:\d{1,4}|[*†‡]+|[ivx]{1,6})[\])]?\.?$/i;
  const all = (e, n) => [...e.getElementsByTagNameNS('*', n)], count = t => t.split(/\s+/).filter(Boolean).length, bare = t => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const attr = (e, n) => e && [...e.attributes].find(a => a.localName === n || a.name === n)?.value;
  const kinds = e => `${attr(e, 'epub:type') || attr(e, 'type') || ''} ${attr(e, 'role') || ''}`.toLowerCase();

  // A link inside the book: the file it leads to, and the place in it.
  function link(from, href) {
    try { const u = new URL(href, 'http://book/' + from.split('/').map(encodeURIComponent).join('/')); return u.host === 'book' ? [decodeURIComponent(u.pathname.slice(1)), decodeURIComponent(u.hash.slice(1))] : null; } catch { return null; }
  }
  // Old books are not always in UTF-8.
  function decode(buffer) {
    const u = new Uint8Array(buffer), head = String.fromCharCode(...u.subarray(0, 600)), said = u[0] === 0xff && u[1] === 0xfe ? 'utf-16le' : u[0] === 0xfe && u[1] === 0xff ? 'utf-16be' : /^[^>]*encoding\s*=\s*["']([\w-]+)/.exec(head)?.[1] || /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] || 'utf-8';
    try { return new TextDecoder(/^utf-?16$/i.test(said) ? 'utf-8' : said).decode(u); } catch { return new TextDecoder().decode(u); }
  }
  const xml = t => { const d = new DOMParser().parseFromString(t.replace(/^\s+/, ''), 'application/xml'); return d.getElementsByTagName('parsererror').length ? null : d; };
  // Many books are not strict XML; those are read as a browser reads a page. There an empty <title/> would swallow all that follows it.
  const page = t => xml(t) || new DOMParser().parseFromString(t.replace(/<\?xml[^>]*\?>/, '').replace(/<([a-z][\w:]*)((?:\s[^<>]*)?)\/>/gi, (m, n, a) => /^(?:br|hr|img|meta|link|input|col|wbr|area|base|source)$/i.test(n) ? m : `<${n}${a}></${n}>`), 'text/html');

  async function read(file) {
    const zip = await ZIP.open(file).catch(() => null), file_ = async n => { const b = n && await zip.bytes(n); return b ? decode(b) : null; };
    const box = zip && xml(await file_('META-INF/container.xml') || ''), at = box && attr(all(box, 'rootfile')[0], 'full-path'), opf = at && xml(await file_(at) || '');
    if (!opf) throw Error(BAD);
    const items = new Map(all(opf, 'item').map(i => [attr(i, 'id'), { path: link(at, attr(i, 'href') || '')?.[0], type: attr(i, 'media-type') || '', is: (attr(i, 'properties') || '').split(/\s+/) }])), list = [...items.values()];
    const spine = all(opf, 'spine')[0], order = all(opf, 'itemref').filter(r => attr(r, 'linear') !== 'no').map(r => items.get(attr(r, 'idref'))).filter(i => i?.path);
    const guide = kind => { const r = all(opf, 'reference').find(r => attr(r, 'type')?.toLowerCase() === kind); return r && link(at, attr(r, 'href') || '')?.[0]; };
    const nav = list.find(i => i.is.includes('nav'))?.path, contents = new Set([nav, guide('toc')]);

    // A shop's lock covers the text itself. Fonts alone are often scrambled in open books.
    const lock = zip.has('META-INF/encryption.xml') && xml(await file_('META-INF/encryption.xml'));
    if (lock) { const shut = new Set(all(lock, 'CipherReference').map(c => link('', attr(c, 'URI') || '')?.[0])); if (order.some(i => shut.has(i.path))) throw Error(LOCKED); }

    // The names of the chapters and where each begins: file -> place in it -> name.
    const names = new Map, name = (from, href, t) => { const l = link(from, href || ''); t = t?.replace(/\s+/g, ' ').trim(); if (!l || !t || /^(?:cover|title ?page|copyright.*|contents|table of contents|כריכה|שער|עמוד השער|תוכן(?: ה?עניינים)?|זכויות.*)$/i.test(t)) return; if (!names.has(l[0])) names.set(l[0], new Map); if (!names.get(l[0]).has(l[1])) names.get(l[0]).set(l[1], t); };
    const ncx = (items.get(attr(spine, 'toc')) || list.find(i => /dtbncx/.test(i.type)))?.path;
    try {
      const d = nav && page(await file_(nav) || ''), n = d && all(d, 'nav').find(n => /\btoc\b/.test(kinds(n)));
      if (n) for (const a of all(n, 'a')) name(nav, attr(a, 'href'), a.textContent);
      if (!names.size && ncx) { const d = xml(await file_(ncx) || ''); if (d) for (const p of all(d, 'navPoint')) name(ncx, attr([...p.children].find(c => c.localName === 'content'), 'src'), [...p.children].find(c => c.localName === 'navLabel')?.textContent); }
    } catch {}

    const docs = [], notes = new Map;
    for (const i of order) {
      if (contents.has(i.path) || docs.some(d => d.path === i.path)) continue;
      const t = await file_(i.path); if (!t) continue;
      const d = page(t), body = all(d, 'body')[0] || d.documentElement; if (!body) continue;
      const links = all(body, 'a').filter(a => attr(a, 'href')), words = bare(body.textContent).length;
      if (links.length > 4 && links.reduce((n, a) => n + bare(a.textContent).length, 0) > .7 * words) continue;      // a page of contents
      for (const a of links) if (refers(a)) { const l = link(i.path, attr(a, 'href')); if (l?.[1]) notes.set(l.join('#'), bare(a.textContent)); }
      docs.push({ path: i.path, body });
    }
    const out = docs.flatMap(d => [{ turn: 1 }, ...text(d.body, d.path, names.get(d.path) || new Map, notes)]);
    let pages; try { pages = WORD.paged(out, 350); } catch { throw Error(EMPTY); }
    const title = all(opf, 'title')[0]?.textContent.replace(/\s+/g, ' ').trim() || '';
    return { pages, title: /^(?:unknown|untitled.*|ללא שם)$/i.test(title) ? '' : title, cover: await cover().catch(() => null) };

    async function cover() {
      const id = attr(all(opf, 'meta').find(m => attr(m, 'name') === 'cover'), 'content'), image = i => /^image\//.test(i?.type || '') && i;
      let i = list.find(i => i.is.includes('cover-image')) || image(items.get(id));
      if (!i) {                                                                  // a first page that holds only a picture
        const p = guide('cover') || order[0]?.path, d = p && page(await file_(p) || ''), pic = d && [...all(d, 'img'), ...all(d, 'image')][0];
        if (pic && bare(all(d, 'body')[0]?.textContent || '').length < 40) { const to = link(p, attr(pic, 'src') || attr(pic, 'href') || '')?.[0]; i = list.find(i => i.path === to); }
      }
      const b = i?.path && await zip.bytes(i.path);
      return b ? new Blob([b], { type: i.type }) : null;
    }
  }
  // The small number that leads to a note.
  const refers = a => /noteref/.test(kinds(a)) || NOTE.test(a.textContent.trim()) && !!(a.closest('sup') || a.querySelector('sup') || /vertical-align\s*:\s*super/.test(attr(a, 'style') || ''));

  function text(body, path, names, notes) {
    const out = [];
    let t = '', head = false, mark = names.get('') || '', dropped = 0;
    // One line break is a line of a poem or an address; two are a new paragraph.
    const flush = () => {
      for (const p of t.split(/\s*\v\s*\v[\s\v]*/)) { const l = p.split('\v').map(x => x.trim()).filter(Boolean).reduce((s, x) => s + (s && (END.test(s) && !head ? '\n' : ' ')) + x, ''); if (bare(l)) { out.push({ t: l, head, mark }); mark = ''; } }
      t = '';
    };
    // A note stands where a small number led to, and begins with that number.
    const isNote = e => {
      if (/\b(?:doc-)?(?:footnotes?|endnotes?|rearnotes?)\b/.test(kinds(e))) return true;
      if (!/^(?:p|li|div|aside|dd|td)$/.test(e.localName)) return false;
      const ids = [attr(e, 'id')]; for (let c = e.firstElementChild, n = 0; c && n < 4; c = c.firstElementChild, n++) ids.push(attr(c, 'id') || attr(c, 'name'));
      const n = ids.map(id => id && notes.get(path + '#' + id)).find(Boolean), s = n && e.textContent.trim();
      return !!n && (e.localName === 'li' || new RegExp(`^[\\[(]?${n}(?![\\p{L}\\p{N}])`, 'iu').test(s));
    };
    (function walk(e) {
      for (const c of e.childNodes) {
        if (c.nodeType === 3 || c.nodeType === 4) { t += c.nodeValue.replace(/\s+/g, ' '); continue; }
        if (c.nodeType !== 1) continue;
        const n = c.localName.toLowerCase(), id = attr(c, 'id') || n === 'a' && attr(c, 'name');
        if (id && names.has(id) && !mark) mark = names.get(id);
        if (n === 'br') { t += '\v'; continue; }
        if (NEVER.has(n) || c.hasAttribute('hidden') || /pagebreak/.test(kinds(c)) || n === 'a' && refers(c) || n === 'sup' && c.querySelector('a') && NOTE.test(c.textContent.trim())) continue;
        if (isNote(c)) { flush(); dropped++; continue; }
        if (n === 'table') { flush(); const from = out.length; walk(c); flush(); out.push(...WORD.table(out.splice(from))); continue; }
        if (!BLOCK.has(n)) { walk(c); continue; }
        flush(); const was = head; head ||= /^h[1-6]$/.test(n); walk(c); flush(); head = was;
      }
    })(body);
    flush();
    if (dropped) while (/^(?:notes|endnotes|footnotes|הערות(?: שוליים| סיום)?)$/i.test(out.at(-1)?.t || '')) out.pop();
    // "Chapter 1" and its name on two lines are one title.
    for (let i = 0; i + 1 < out.length; i++) if (out[i].head && out[i + 1].head && count(out[i].t) < 4 && count(out[i + 1].t) < 20 && /^(?:(?:פרק|חלק|שער|chapter|part|book)\s+\S+(?:\s\S+)?|\d+|[ivxl]+|[א-ת]{1,2}['׳]?)[.:]?$/i.test(out[i].t)) { out[i].t = out[i].t.replace(/[.:]$/, '') + ': ' + out[i + 1].t; out.splice(i + 1, 1); }
    // A chapter in the table of contents whose title is not marked as one in the text, or is only a picture.
    return out.flatMap((x, i) => {
      if (!x.mark || out.slice(i, i + 3).some(y => y.head)) return [x];
      const a = bare(x.mark), b = bare(x.t);
      if (count(x.t) <= 25 && (a.includes(b) || b.includes(a) && count(x.t) < 15)) { x.head = true; return [x]; }
      return [{ t: x.mark, head: true }, x];
    });
  }
  return { read };
})();

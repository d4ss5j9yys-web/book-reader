// Files that belong to one book, and the contents a book opens with.
// Every file stays whole, with its recordings, notes and place. It only carries `part`: which book it belongs to, the book's name, and its number there.
const CHAPTERS = (() => {
  const el = (n, c, t) => { const e = document.createElement(n); if (c) e.className = c; if (t !== undefined) e.textContent = t; return e; };
  let shown = null, open = null, editing = false, gathering = null, seq = 0;                   // open: { of } a book of several files, or { id } one file with headings

  // The shelf as the reader thinks of it: single files, and books made of several.
  function shelf(l) {
    const out = [], by = new Map;
    for (const b of l) {
      if (!b.part?.of) { out.push({ one: b, key: { id: b.id }, title: b.title, files: [b] }); continue; }
      let g = by.get(b.part.of);
      if (!g) { by.set(b.part.of, g = { key: { of: b.part.of }, files: [], t: -1 }); out.push(g); }
      g.files.push(b); if (b.part.t > g.t) { g.t = b.part.t; g.title = b.part.name || 'ספר'; }      // the name given last, on any device
    }
    for (const g of by.values()) g.files.sort((x, y) => x.part.n - y.part.n || (x.id < y.id ? -1 : 1));
    return out;
  }
  const find = (l, key) => shelf(l).find(g => key.of ? g.key.of === key.of : g.one?.id === key.id);
  const nameOf = (b, i) => b.title === 'ספר חדש' ? `פרק ${i + 1}` : b.title;
  const save = (of, name, files) => post('group', JSON.stringify({ of, name, ids: files.map(b => b.id || b) }));
  const placed = b => +store('placed-' + b.id) || (store('pg-' + b.id) ? 1 : 0);
  const read = g => { const n = g.files.reduce((s, b) => s + b.words, 0); return n ? g.files.reduce((s, b) => s + (placed(b) ? done(b) ? b.words : Math.min(b.words, +store('at-' + b.id) || 0) : 0), 0) / n : 0; };      // the part of a book of chapters that was read
  const done = b => b.words > 0 && +store('at-' + b.id) >= b.words - 12 && placed(b) > 0;

  const left = g => g.files.reduce((s, b) => s + (done(b) ? 0 : wordsLeft(b)), 0);

  // Headings, with the number of the word where each begins. Two that follow each other ("Chapter 2", then its name) are one line.
  const known = new WeakMap;
  function heads(b) {
    const k = known.get(b.segments); if (k) return k;
    const out = []; let i = 0, end = -1;
    for (const s of b.segments) s.paras.forEach((p, n) => {
      const w = p.split(/\s+/).filter(Boolean).length;
      if (w && (s.heads || []).includes(n)) { const t = p.replace(/^(?:כותרת|Title): /, ''); if (i === end && out.at(-1).t.length < 60) out.at(-1).t += ' · ' + t; else out.push({ i, t, page: s.page }); end = i + w; }
      i += w;
    });
    known.set(b.segments, out); return out;
  }
  const where = () => !book ? null : book.part?.of ? { of: book.part.of } : heads(book).length > 1 ? { id: book.id } : null;      // the contents of the open book, when it has any
  const page = () => where() || { id: book.id };                                 // the page of the open book; one without chapters has a page too
  const back = () => book ? view(page()) : home();
  const openAny = g => view(g.key);
  async function at_(id, i) { await openBook(id, 'reader'); if (book?.id === id && words[i]) place(i, true); }

  // ---------- the contents ----------
  function row(n, title, small, now, go) {
    const r = el('div', 'chap' + (now ? ' now' : '')), b = el('button', 'to'), s = el('span');
    s.append(el('b', '', title), el('small', '', small)); b.append(el('i', '', n), s); b.onclick = go; if (now) b.setAttribute('aria-current', 'true');
    r.append(b); return r;
  }
  function goOn(title, small, go) { const c = $('#chapgo'); c.hidden = false; c.querySelector('b').textContent = title; c.querySelector('small').textContent = small; c.onclick = go; }
  async function view(key, edit) {
    const mine = ++seq, was = open && (open.of || open.id) === (key.of || key.id) && !$('#chapters').hidden;
    if (!was) editing = false; if (edit !== undefined) editing = edit;
    if (!was) { study.leave?.(); stop(); turn++; book = null; $('#chaplist').replaceChildren(); $('#chapgo').hidden = true; $('#chaptitle').textContent = ''; }
    open = key; if (!was) { shown = null; $('#chapacts').hidden = true; show('chapters'); }
    try {
      const g = find(await api('books'), key), b = g && !key.of ? await api('book/' + key.id) : null;
      if (mine !== seq || $('#chapters').hidden) return;
      if (!g) return home();
      shown = g; $('#chapacts').hidden = editing; $('#chapacts .moveopen').hidden = !!key.of; $('#chapadd').hidden = !editing;      // a file goes to another device by itself, from its own pages
      const cover = g.files.find(f => f.cover);
      wear(key.of || key.id, cover); mini($('#chapdrawn'), key.of || key.id, cover); $('#chapcover').hidden = !cover; if (cover) coverOf(cover).then(u => mine === seq && ($('#chapcover').src = u), () => $('#chapcover').hidden = true);
      $('#chaptitle').textContent = g.title; $('#chapters').classList.toggle('editing', editing); $('#chaptitle').hidden = editing; $('#chapname').hidden = !editing; $('#chapname').value = g.title;
      $('#chapedit').hidden = !key.of; $('#chapedit').textContent = editing ? 'סיום' : 'עריכה'; $('#chapedit').classList.toggle('main', editing); $('#chaptools').hidden = !editing; $('#chapcoverword').textContent = cover ? 'החלף כריכה' : 'הוסף כריכה';
      $('#chappages').hidden = !!key.of; $('#chapgo').hidden = true;
      const part = g.files.some(begun) && !editing ? read(g) : 0, more = !part || g.files.some(f => f.open) ? '' : g.files.every(done) ? ', נקרא' : ', עוד ' + lasts(left(g));
      const ready = prep(g.files), rings = [], text = b ? b.segments.length > 0 : g.files.some(f => f.words), draw = s => prepBox($('#chapprep'), s, text ? 'אפשר כבר להתחיל לקרוא. השאר מתווסף לבד.' : 'העמוד הראשון בזיהוי…'), tell = s => !text && s.wait !== ready.wait ? view(open) : draw(s);
      draw(ready); if (editing) $('#chapprep').hidden = true; else if (ready.going) rings.push({ ids: g.files.map(f => f.id), paint: tell }); watch(rings);
      $('#chapbar').hidden = !part; $('#chapbar').style.setProperty('--part', part);
      if (b) {
        const l = heads(b), i = +store('at-' + b.id) || 0, on = placed(b) ? l.findLastIndex(h => h.i <= i) : -1;
        $('#chapsum').textContent = (l.length > 1 ? l.length + ' פרקים, ' : '') + (b.pages.length === 1 ? 'עמוד אחד' : b.pages.length + ' עמודים') + more;
        if (text) goOn(...(placed(b) ? ['המשך מהמקום שעצרת', at(g.one)] : ['התחל להקשיב', l[0]?.t || 'מההתחלה']), () => openBook(b.id, 'reader', true));
        $('#chaplist').replaceChildren(...(l.length > 1 ? l : []).map((h, n) => row(n + 1, h.t, 'עמוד ' + h.page + (n === on ? ' · אתה כאן' : ''), n === on, () => at_(b.id, h.i))));
        return;
      }
      const f = g.files, last = f.reduce((x, y) => placed(y) > (x ? placed(x) : 0) ? y : x, null);
      $('#chapsum').textContent = editing ? 'שנה את שם הספר, את שמות הפרקים ואת הסדר.' : f.length === 1 ? 'פרק אחד' : `${f.length} פרקים${more}`;
      if (!last && !editing && f.length) goOn('התחל להקשיב', nameOf(f[0], 0), () => openBook(f[0].id, 'reader', true));
      if (last && !editing) goOn('המשך: ' + nameOf(last, f.indexOf(last)), at(last), () => openBook(last.id, 'reader', true));
      $('#chaplist').replaceChildren(...f.map((b, n) => editing ? editRow(g, b, n) : (() => {
        const r = row(done(b) ? '✓' : n + 1, nameOf(b, n), done(b) ? 'נקרא' : at(b), b === last, () => openBook(b.id, 'reader')), m = el('button', 'dots', '⋯'), s = prep([b]);
        if (s.going) { const i = el('button'), t = r.querySelector('small'), paint = s => { s.title = nameOf(b, n); ring(i, s); t.textContent = s.going ? (s.off ? 'מושהה, ' : s.later ? 'בתור, ' : '') + s.text + s.unit : at(b); }; r.querySelector('i').remove(); paint(s); r.prepend(i); rings.push({ ids: [b.id], paint }); }
        m.setAttribute('aria-label', 'העמודים של ' + nameOf(b, n)); m.onclick = () => openBook(b.id, 'pages'); r.append(m); return r;
      })()));
    } catch (e) { fail(e); }
  }
  // The same list over the reading screen. The voice goes on until a chapter is chosen, and then from there.
  async function jump() {
    const w = where(), id = book?.id; if (!w) return;
    try {
      const l = heads(book), on = l.findLastIndex(h => h.i <= cur), inner = l.length > 1 ? l.map((h, n) => row(w.of ? '' : n + 1, h.t, 'עמוד ' + h.page, n === on, () => { $('#jump').close(); if (want) playFrom(h.i); else place(h.i, true); })) : [];
      let rows = inner;
      if (w.of) {
        const f = find(await api('books'), w)?.files || []; if (book?.id !== id) return;
        rows = f.flatMap((b, n) => { const now = b.id === id, r = row(done(b) && !now ? '✓' : n + 1, nameOf(b, n), done(b) && !now ? 'נקרא' : at(b), now && !inner.length, () => { $('#jump').close(); if (!now) openBook(b.id, 'reader', want); }); for (const x of now ? inner : []) x.classList.add('in'); return now ? [r, ...inner] : [r]; });
      }
      $('#jumplist').replaceChildren(...rows); $('#jump').showModal(); $('#jumplist [aria-current]')?.scrollIntoView({ block: 'center' });
    } catch (e) { fail(e); }
  }
  function editRow(g, b, n) {
    const r = el('div', 'chap edit'), t = el('input'), f = g.files, ends = el('span', 'group');
    t.value = nameOf(b, n); t.setAttribute('aria-label', `שם פרק ${n + 1}`); t.maxLength = 80;
    t.onchange = () => t.value.trim() && post(`book/${b.id}/title`, t.value).catch(fail);
    const called = () => $('#chapname').value.trim() || g.title;                 // also when it was changed a moment ago
    const move = d => async () => { const l = [...f]; [l[n], l[n + d]] = [l[n + d], l[n]]; try { await save(g.key.of, called(), l); await view(g.key); $('#chaplist').children[n + d]?.querySelectorAll('.group button')[d < 0 ? 0 : 1]?.focus(); } catch (e) { fail(e); } };
    for (const [c, d, say_] of [['↑', -1, 'העלה'], ['↓', 1, 'הורד']]) { const k = el('button', '', c); k.setAttribute('aria-label', `${say_} את ${t.value}`); k.disabled = !f[n + d]; k.onclick = move(d); ends.append(k); }
    const out = el('button', '', 'הוצא'); out.setAttribute('aria-label', `הוצא את ${t.value} מהספר. הקובץ יחזור למדף`);
    out.onclick = async () => { try { await save(g.key.of, called(), f.filter(x => x !== b)); await view(g.key); say(`"${t.value}" חזר למדף כקובץ נפרד`, 4000); } catch (e) { fail(e); } };
    ends.append(out); r.append(el('i', '', n + 1), t, ends); return r;
  }

  // ---------- gathering files from the shelf ----------
  function gather(on) { gathering = on ? [] : null; home(); }
  function picked(g, r) {
    const e = r.querySelector('.cover'), k = gathering.indexOf(g);
    if (k < 0) gathering.push(g); else gathering.splice(k, 1);
    for (const f of $('#shelf').querySelectorAll('.cover')) { const n = gathering.indexOf(f.group); f.setAttribute('aria-pressed', n >= 0); f.querySelector('.no')?.remove(); if (n >= 0) f.append(el('i', 'no', n + 1)); }
    e.focus(); bar();
  }
  function bar() { const n = gathering?.length || 0; $('#gatherbar').hidden = !gathering; $('#gathergo').disabled = n < 2; $('#gathergo').textContent = n < 2 ? 'בחר לפי סדר הפרקים' : `צור ספר מ-${n} שבחרת`; }
  async function make() {
    const l = gathering, old = l.find(g => g.key.of), of = old?.key.of || LOCAL.rid();
    try { await save(of, old?.title || l[0].title, l.flatMap(g => g.files)); gathering = null; bar(); await view({ of }, true); } catch (e) { fail(e); }
  }

  // ---------- a new file: a book of its own, or a chapter of one that exists ----------
  async function add_(key) {
    try {
      const l = shelf(await api('books')), s = $('#into');
      s.replaceChildren(new Option('ספר חדש', ''), ...l.map(g => new Option('פרק חדש ב: ' + g.title, g.key.of ? 'g' + g.key.of : 'b' + g.one.id)));
      s.value = !key ? '' : key.of ? 'g' + key.of : 'b' + key.id; if (s.selectedIndex < 0) s.value = '';
      $('#intobox').hidden = !l.length; $('#add').showModal();
    } catch (e) { fail(e); }
  }
  async function join(id, to) {                                                  // to: what was chosen in the window
    if (!to) return;
    const l = await api('books'), g = find(l, to[0] === 'g' ? { of: to.slice(1) } : { id: to.slice(1) }); if (!g) return;
    await save(g.key.of || LOCAL.rid(), g.title, [...g.files, id]);
  }

  // The way on to the next chapter, at the end of the text.
  let following = null;
  async function next() {
    const id = book?.id; following = null; tail(); if (!book?.part?.of) return;
    const f = find(await api('books'), { of: book.part.of })?.files || [], i = f.findIndex(b => b.id === id);
    if (book?.id !== id || i < 0 || !f[i + 1]) return;
    following = { id: f[i + 1].id, title: nameOf(f[i + 1], i + 1) }; tail();
  }
  function tail() {
    $('#text .next')?.remove(); if (!following || !book || !words.length) return;
    const b = el('button', 'next'), s = el('span'), to = following; s.append(el('small', '', 'הפרק הבא'), el('b', '', to.title)); b.append(s);
    b.onclick = e => { e.stopPropagation(); openBook(to.id, 'reader', want); }; $('#text').append(b);
  }

  function init() {
    $('#chaplib').onclick = () => home(); $('#gather').onclick = () => gather(true); $('#gatherno').onclick = () => gather(false); $('#gathergo').onclick = make;
    $('#chapedit').onclick = () => view(open, !editing); $('#chapadd').onclick = () => add_(open); every('.newchap', () => add_(!book ? open : book.part?.of ? { of: book.part.of } : { id: book.id }));
    $('#chappages').onclick = () => openBook(open.id, 'pages');
    $('#chapname').onchange = async e => { const v = e.target.value.trim(); if (!v || !open?.of) return; try { const g = find(await api('books'), open); if (g) await save(open.of, v, g.files); $('#chaptitle').textContent = v; } catch (x) { fail(x); } };
    sureTap($('#chapsplit'), 'לחץ שוב לפירוק', async () => { await save(open.of, '', []); await home(); say('הספר פורק. כל הפרקים חזרו למדף.', 5000); });
    $('#chapcoverin').onclick = e => { e.target.value = ''; };
    $('#chapcoverin').onchange = async e => { const f = e.target.files[0], key = open; if (!f || !key) return; try { const g = find(await api('books'), key), j = await shrink(f, 1000); if (j === f) throw Error('התמונה לא נפתחה. נסה תמונה אחרת.'); await post(`book/${g.files[0].id}/cover`, j); if (open === key) await view(key); say('הכריכה נשמרה', 4000); } catch (x) { fail(x); } };
  }
  // Something changed on another device while the shelf or a contents page is on the screen.
  const refresh = () => $('#chapters').hidden ? home() : view(open);
  const rename = (s, name) => save(s.of, name, s.files);
  return { rename, get shown() { return shown; }, shelf, read, left, done, jump, view, where, back, openAny, picked, bar, add: add_, join, next, tail, init, refresh, heads, get gathering() { return gathering; }, get busy() { return !!gathering || editing && !$('#chapters').hidden; }, get following() { return following; } };
})();

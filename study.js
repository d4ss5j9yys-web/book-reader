// Reading in depth, on a tablet: highlights, notes, points beside the text, contents, search and the original page.
(() => {
  const tablet = matchMedia('(min-width:700px) and (min-height:541px)'), wide = matchMedia('(min-width:1000px) and (min-height:541px) and (orientation:landscape)'), body = document.body, T = $('#text');
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const bare = t => t.replace(/^(?:כותרת|Title): /, ''), quote = (i, n) => words.slice(i, i + n).map(w => w.textContent).join(' ');
  const reading = () => book && !$('#reader').hidden, paned = () => body.classList.contains('paned');

  // ---------- where the eyes are ----------
  let eye = { i: 0, top: 0 };
  function look() {
    if (!reading() || !words.length) return;
    const top = $('#rtop').getBoundingClientRect().bottom + 10;
    let lo = 0, hi = words.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; words[m].getBoundingClientRect().top < top ? lo = m + 1 : hi = m; }
    eye = { i: lo, top: words[lo].getBoundingClientRect().top };
  }
  // The word being read if it is on the screen, or else the first word on the screen.
  function here() { const r = words[cur]?.getBoundingClientRect(); if (want || r && r.top > 60 && r.bottom < innerHeight - 90) return cur; look(); return eye.i; }
  const pageAt = i => book.segments[words[i]?.c]?.page || 1;
  let lookT;
  addEventListener('scroll', () => { clearTimeout(lookT); lookT = setTimeout(() => { look(); source(); }, 250); }, { passive: true });
  function settle() { const w = words[eye.i]; if (reading() && w) { scrollBy(0, w.getBoundingClientRect().top - eye.top); ruler(); } }      // the lines were laid out anew: the same words stay in sight
  let width = innerWidth;
  addEventListener('resize', () => { if (tablet.matches && innerWidth !== width) requestAnimationFrame(settle); width = innerWidth; });
  let back = null, backT;
  function jump(i) {
    if (!words[i]) return;
    back = here(); $('#ret').hidden = false; clearTimeout(backT); backT = setTimeout(() => $('#ret').hidden = true, 20000);
    if (!wide.matches) pane(false);
    if (want) playFrom(i); else place(i, true);
  }
  $('#ret').onclick = () => { $('#ret').hidden = true; if (want) playFrom(back); else place(back, true); };

  // ---------- the pane ----------
  let tab = store('panetab') || 'notes';
  function pane(on, t) {
    if (t) { tab = t; store('panetab', t); }
    if (on !== paned()) { look(); body.classList.toggle('paned', on); if (wide.matches) { store('pane', on ? 1 : 0); settle(); } }
    $('#paneb').setAttribute('aria-pressed', on);
    for (const b of $('#tabs').querySelectorAll('[data-t]')) b.setAttribute('aria-selected', b.dataset.t === tab);
    for (const s of $('#pane').querySelectorAll('[data-s]')) s.hidden = s.dataset.s !== tab;
    if (on) { if (tab === 'toc') contents(); if (tab === 'src') source(); if (tab === 'notes') list(); }
  }
  $('#paneb').onclick = () => pane(!paned()); $('#panex').onclick = () => pane(false);
  $('#tabs').onclick = e => { const t = e.target.dataset.t; if (t) pane(true, t); };
  wide.onchange = () => pane(wide.matches && store('pane') !== '0');
  pane(wide.matches && store('pane') !== '0');

  // ---------- highlights and notes ----------
  const drafts = new Map, timers = new Map, spot = new Map;                      // what is being typed; and where each note's words are now
  const marks = () => (book?.marks || []).map(m => drafts.get(m.id) || m);
  function find(m) {                                                             // the text may have changed since: look for the same words, nearest first
    const l = m.text.split(' ').filter(Boolean), at = i => l.every((t, k) => words[i + k]?.textContent === t);
    if (!l.length) return words[m.at] ? m.at : -1;
    for (let d = 0; d <= words.length + m.at; d++) { if (words[m.at + d] && at(m.at + d)) return m.at + d; if (d && m.at >= d && at(m.at - d)) return m.at - d; }
    return -1;
  }
  let painted = '';
  function paint() {
    if (!book) return;
    const now = JSON.stringify([book.id, book.rev, words.length, marks().map(m => [m.id, m.at, m.n, m.color, !!m.note, !!m.ink])]);
    if (now === painted && (!words.length || !words[0].fresh)) return;
    painted = now; if (words[0]) words[0].fresh = false;
    for (const e of T.querySelectorAll('.m-y,.m-g,.m-b,.m-p,.noted')) e.classList.remove('m-y', 'm-g', 'm-b', 'm-p', 'noted');
    spot.clear();
    for (const m of marks()) { const i = find(m); spot.set(m.id, i); if (i >= 0) for (let k = i; k < i + m.n; k++) { const c = words[k]?.classList; if (!c) break; c.remove('m-y', 'm-g', 'm-b', 'm-p'); c.add('m-' + (m.color || 'y')); if (has(m)) c.add('noted'); } }
  }
  const has = m => !!(m.note.trim() || m.ink);
  const sorted = () => marks().sort((a, b) => (spot.get(a.id) < 0) - (spot.get(b.id) < 0) || spot.get(a.id) - spot.get(b.id) || a.time - b.time);
  async function keep(id, m) {
    clearTimeout(timers.get(m.id)); timers.delete(m.id);
    try { const l = await post(`book/${id}/mark`, JSON.stringify(m)); if (!timers.has(m.id)) drafts.delete(m.id); if (book?.id === id) book.marks = l; } catch (e) { fail(e); }
  }
  function put(m) { const l = book.marks ||= [], i = l.findIndex(x => x.id === m.id); if (m.gone) l.splice(i, i < 0 ? 0 : 1); else if (i < 0) l.push(m); else l[i] = m; if (!m.gone) drafts.set(m.id, m); else drafts.delete(m.id); paint(); list(); keep(book.id, m); }
  const flush = () => { if (book) for (const id of [...timers.keys()]) keep(book.id, drafts.get(id)); };
  document.addEventListener('visibilitychange', () => document.hidden && flush()); addEventListener('pagehide', flush);
  const make = (at, n, color, note = '') => ({ id: LOCAL.rid(), at, n, page: pageAt(at), text: n ? quote(at, n) : quote(at, 6), color, note, time: Date.now() });
  const grow = t => { t.style.height = 'auto'; if (t.scrollHeight) t.style.height = t.scrollHeight + 2 + 'px'; };
  let listed = '', waitT;
  function list(force) {
    if (!book || !paned() || tab !== 'notes') return;
    const l = sorted(), now = JSON.stringify([book.id, l.map(m => [m.id, m.color, m.ink, spot.get(m.id)])]), box = $('#marks');
    $('#outs').hidden = !l.length;
    if (now === listed && !force || box.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') return;                                        // never redrawn under the typing hand
    listed = now;
    if (!l.length) { box.replaceChildren(el('p', 'note', 'עוד אין הערות. כתוב כאן נקודה, או העבר את ה-Apple Pencil על מילים כדי לסמן אותן. בלי עט: לחץ על סמל העט למעלה וגרור באצבע.')); return; }
    box.replaceChildren(...l.map(m => {
      const d = el('div', 'mk ' + (m.n ? m.color || 'y' : '')), t = el('textarea'), end = el('div', 'end'), go = el('button', '', `עמוד ${m.page}`), del = el('button', '', 'מחק'), i = spot.get(m.id), id = book.id;
      d.dataset.id = m.id;
      if (m.n) { const q = el('button', 'q', bare(m.text)); q.onclick = () => jump(spot.get(m.id)); q.disabled = i < 0; d.append(q); }
      if (m.ink) {
        const w = el('button', 'drawn', 'כתב יד…'); w.setAttribute('aria-label', 'הערה בכתב יד. נגיעה פותחת לעריכה'); w.onclick = () => byHand(m.id); d.append(w);
        INK.load(id, m).then(s => { if (!s) { w.textContent = 'כתב היד עוד לא הגיע מהמכשיר השני'; clearTimeout(waitT); waitT = setTimeout(() => list(true), 15000); return; } if (!s.length) return void w.remove(); const b = INK.picture(s, 1), k = Math.min(.8, ((box.clientWidth || 360) - 54) / b.units.w), r = Math.min(3, devicePixelRatio || 1), c = INK.picture(s, k * r); c.style.width = c.width / r + 'px'; w.replaceChildren(c); }, () => w.textContent = 'כתב היד לא נפתח');
      }
      t.value = m.note; t.rows = 1; t.dir = 'auto'; t.placeholder = m.n ? 'הערה…' : 'נקודה'; t.setAttribute('aria-label', m.n ? 'הערה על הקטע' : 'נקודה');
      t.oninput = () => { grow(t); const x = { ...(drafts.get(m.id) || marks().find(y => y.id === m.id) || m), note: t.value }; drafts.set(m.id, x); clearTimeout(timers.get(m.id)); timers.set(m.id, setTimeout(keep, 500, id, x)); paint(); };
      go.onclick = () => jump(spot.get(m.id)); go.disabled = i < 0; if (i < 0) go.textContent += ' · הטקסט השתנה';
      sureTap(del, 'למחוק?', async () => { clearTimeout(timers.get(m.id)); timers.delete(m.id); change([{ ...(marks().find(x => x.id === m.id) || m), gone: true }]); });
      if (m.n) { const c = el('button', '', 'העתק'); c.onclick = () => copyOnly(i < 0 ? bare(m.text) : passage(i, i + m.n - 1)); end.append(c); }
      if (!m.ink) { const h = el('button', '', 'כתב יד'); h.onclick = () => byHand(m.id); end.prepend(go); end.append(h, del); } else { end.prepend(go); end.append(del); } d.append(t, end); return d;
    }));
    for (const t of box.querySelectorAll('textarea')) grow(t);
  }
  $('#marks').addEventListener('focusout', () => setTimeout(list, 200));         // notes that came from another device meanwhile
  const write = id => { pane(true, 'notes'); const t = $(`#marks [data-id="${id}"] textarea`); t?.focus(); t?.scrollIntoView({ block: 'center' }); };
  function point() { const t = $('#point'), v = t.value.trim(); if (!v || !words.length) return; t.value = ''; const m = make(here(), 0, '', v); put(m); $(`#marks [data-id="${m.id}"]`)?.scrollIntoView({ block: 'nearest' }); }
  $('#pointadd').onclick = point;
  // Writing by hand: on a note that exists, or a new point at the place being read. The drawing is a file; the note holds its version.
  // If the note was deleted on another device meanwhile, what was written is kept as a new one.
  async function byHand(id, i) {
    const b = book.id, m0 = id && marks().find(m => m.id === id), at = m0 ? 0 : i ?? here(), first = m0?.ink ? await INK.load(b, m0).catch(() => null) : [];
    if (book?.id !== b) return;
    if (!first) return say('כתב היד עוד לא הגיע מהמכשיר השני.', 4000);
    let mine = m0?.id;
    if (!wide.matches) pane(false);
    choose(null);
    INK.open(m0?.n ? bare(m0.text) : `נקודה, עמוד ${m0 ? m0.page : pageAt(at)}`, first, strokes => {
      if (book?.id !== b) return;
      const m = mine ? marks().find(x => x.id === mine) : null;
      if (!m && !strokes.length) return;                                         // nothing was written
      if (!strokes.length) { if (!m.n && !m.note.trim()) { mine = null; put({ ...m, gone: true }); } else put({ ...m, ink: 0 }); return; }
      const next = { ...(m || (m0 ? { ...m0, id: LOCAL.rid() } : make(at, 0, ''))), ink: Date.now() }, key = INK.keyOf(b, next);
      mine = next.id; INK.cache.set(key, strokes);
      LOCAL.inside.write('files', key, new TextEncoder().encode(JSON.stringify({ v: 1, strokes })).buffer).catch(fail);      // the drawing before this one is cleared at the next start, when the note is surely kept
      put(next);
    });
  }
  $('#pointink').onclick = () => words.length && byHand();
  $('#inkshare').onclick = () => { const f = new File([INK.png(INK.strokes).bytes], 'כתב יד.png', { type: 'image/png' }); hand({ files: [f] }, () => saveAs(f)); };
  $('#point').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); point(); } };

  // ---------- marking ----------
  // The Pencil marks, always and at once, in the chosen colour. A finger scrolls and plays; it marks only where no Pencil was ever used, or by the setting.
  let marking = false, pick = null, drag = null, swallow = false, penAt = 0, dismissed = false, pickT, ink = store('ink') || 'y';
  const pencil = () => store('pencil') === '1', fingers = () => (store('fingermark') ?? (pencil() ? '0' : '1')) === '1';
  const done = [];                                                               // what can be undone: for each step, the marks as they were before it
  function change(list) { done.push(list.map(m => ({ id: m.id, was: marks().find(x => x.id === m.id) }))); if (done.length > 50) done.shift(); for (const m of list) put(m); showTools(); }
  function undo() { const l = done.pop(); choose(null); if (!l) return; for (const { id, was } of l.reverse()) { const now = marks().find(m => m.id === id); if (was) put({ ...was, note: now?.note || was.note, ink: now ? now.ink : was.ink }); else if (now) put({ ...now, gone: true }); } showTools(); say('בוטל', 1200); }
  function choose(p, quiet) {                                                    // quiet: the words are already marked, only the buttons are offered for a moment
    clearTimeout(pickT);
    for (const w of T.querySelectorAll('.pick')) w.classList.remove('pick');
    pick = p; $('#pick').hidden = !p; if (!p) return;
    $('#ret').hidden = true; $('#pickdel').hidden = !p.id;
    if (quiet) pickT = setTimeout(() => choose(null), 5000); else for (let k = p.from; k <= p.to; k++) words[k]?.classList.add('pick');
  }
  function showTools() {
    for (const b of $('#pens').querySelectorAll('[data-ink]')) b.setAttribute('aria-pressed', b.dataset.ink === ink);
    $('#undo').disabled = !done.length; $('#fingers').setAttribute('aria-checked', fingers());
  }
  function mode(on) {
    marking = on; body.classList.toggle('marking', on); $('#pens').hidden = !on; $('#marker').setAttribute('aria-pressed', on); $('#fpen').setAttribute('aria-pressed', on); choose(null);
    if (!on && ink === 'x') ink = store('ink') || 'y';                           // an eraser is not left on where it cannot be seen
    showTools();
    if (on && !focused()) say(fingers() ? 'גרירה על מילים מסמנת אותן. נגיעה במשפט בוחרת אותו. לגלילה: גרור ליד המילים.' : 'העט מסמן. האצבע גוללת ומפעילה הקראה.', 4000); else if (/^(גרירה על מילים|העט מסמן)/.test($('#status').textContent)) say('');
  }
  $('#marker').onclick = () => { dismissed = marking; mode(!marking); };
  $('#pens').onclick = e => { const i = e.target.closest('[data-ink]')?.dataset.ink; if (i) { ink = i; if (i !== 'x') store('ink', i); choose(null); showTools(); } };
  $('#undo').onclick = undo;
  // ---------- the fan: the tools around the tip of the Pencil ----------
  // The press on the Pencil itself does not reach a web page, so resting the tip on the page opens it.
  const FAN = [['y', 'צהוב'], ['g', 'ירוק'], ['b', 'כחול'], ['p', 'ורוד'], ['x', 'מחק', 'i-rub'], ['undo', 'בטל פעולה אחרונה', 'i-undo'], ['hand', 'כתב יד', 'i-pen'], ['play', 'הקרא מכאן', 'i-play']];
  function fan(x, y, i, corner) {
    const box = $('#fan'), l = FAN.filter(([k]) => k !== 'play' || i !== undefined), W = innerWidth, r = corner ? 236 : 132;
    if (!corner) x = Math.max(r + 34, Math.min(W - r - 34, x));
    const down = !corner && y - r < 40, from = corner ? 90 : 0, span = corner ? 80 : 180;
    choose(null); hover();
    box.replaceChildren(...l.map(([k, name, icon], n) => {
      const b = el('button'), a = (from + span * n / (l.length - 1)) * Math.PI / 180;
      b.dataset.k = k; b.setAttribute('aria-label', name); b.title = name; b.innerHTML = icon ? `<svg width="26" height="26"><use href="#${icon}"/></svg>` : '<i></i>';
      b.style.left = x + r * Math.cos(a) + 'px'; b.style.top = y + (down ? 1 : -1) * r * Math.sin(a) + 'px'; b.style.setProperty('--x', -r * Math.cos(a) + 'px'); b.style.setProperty('--y', (down ? -1 : 1) * r * Math.sin(a) + 'px');
      if (k === ink && marking) b.setAttribute('aria-pressed', true); b.disabled = k === 'undo' && !done.length;
      b.onclick = () => {
        close(); if (k === 'undo') return undo(); if (k === 'play') return playFrom(i);
        if (!marking) { dismissed = false; mode(true); }
        if (k === 'hand') { const m = i !== undefined && marks().filter(m => m.n && spot.get(m.id) <= i && i < spot.get(m.id) + m.n).at(-1); return byHand(m ? m.id : undefined, i); }
        ink = k; if (k !== 'x') store('ink', k); showTools();
      };
      return b;
    }));
    box.hidden = false; if (corner) box.firstChild.focus({ preventScroll: true });
  }
  const close = () => { $('#fan').hidden = true; $('#fan').replaceChildren(); };
  function aim(x, y) { let best = null, d = 36; for (const b of $('#fan').children) { const r = b.getBoundingClientRect(), q = Math.hypot(r.x + r.width / 2 - x, r.y + r.height / 2 - y); b.classList.remove('aim'); if (q < d && !b.disabled) { d = q; best = b; } } best?.classList.add('aim'); return best; }
  addEventListener('pointerdown', e => { if ($('#fan').hidden || $('#fan').contains(e.target)) return; if (e.target.closest?.('#fpen')) return; close(); e.stopPropagation(); if (e.pointerType === 'pen') penAt = Date.now(); swallow = true; setTimeout(() => swallow = false, 700); }, true);
  addEventListener('scroll', () => $('#fan').hidden || drag || close(), { passive: true });
  addEventListener('resize', close);
  $('#fpen').onclick = () => { if (marking) { dismissed = true; return mode(false); } if (!$('#fan').hidden) return close(); const r = $('#fpen').getBoundingClientRect(); fan(r.x + r.width / 2, r.y + r.height / 2, undefined, true); };
  study.esc = () => { if (!$('#fan').hidden) close(); else if (INK.on) INK.close(); else if (pick) choose(null); else return false; return true; };
  $('#fingers').onclick = () => { store('fingermark', fingers() ? '0' : '1'); showTools(); };
  const sentence = i => { let from = i, to = i; const s = words[i].s; while (words[from - 1]?.s === s) from--; while (words[to + 1]?.s === s) to++; return { from, to }; };
  function wordAt(x, y) { for (const dy of [0, -12, 12]) for (const dx of [0, 8, -8, 24, -24]) { const i = document.elementFromPoint(x + dx, y + dy)?.i; if (i !== undefined) return i; } }
  const mine = (pen, target) => tablet.matches && (pen || marking && fingers() && target?.i !== undefined);
  const palm = () => drag?.pen || Date.now() - penAt < 350;                      // a hand resting on the glass while the Pencil writes
  T.addEventListener('touchstart', e => {
    if (!e.cancelable || e.target.closest?.('button')) return;
    for (const t of e.changedTouches) { const pen = t.touchType === 'stylus'; if (pen ? mine(true) : tablet.matches && drag?.pen || e.touches.length === 1 && mine(false, e.target)) return e.preventDefault(); }
  }, { passive: false });
  T.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;                                      // the way to the next chapter
    const pen = e.pointerType === 'pen';
    if (pen && tablet.matches) {
      penAt = Date.now(); hover();
      if (!pencil()) { store('pencil', 1); dismissed = false; showTools(); }
      if (!marking && !dismissed) mode(true);
    } else if (e.pointerType === 'touch' && tablet.matches && palm()) { e.stopPropagation(); swallow = true; setTimeout(() => swallow = false, 700); return; }
    if (!e.isPrimary || e.button || drag || !mine(pen, e.target)) return;
    const i = e.target.i ?? wordAt(e.clientX, e.clientY);
    e.stopPropagation(); clearTimeout(pickT);
    drag = { from: i, to: i, moved: false, pen, id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }; requestAnimationFrame(pull);
    if (pen) { const d = drag; d.hold = setTimeout(() => { if (drag === d && !d.moved) { d.fan = true; fan(d.x, d.y, i); } }, 450); }
  }, true);
  study.busy = () => !!drag;                                                     // the reading goes on, but the page does not move under the hand
  function reach() {
    const i = wordAt(drag.x, drag.y), far = Math.hypot(drag.x - drag.x0, drag.y - drag.y0);
    if (i === undefined || !drag.moved && far < (i === drag.to ? 12 : 5) || drag.moved && i === drag.to) return;
    clearTimeout(drag.hold); drag.moved = true; drag.from ??= i; drag.to = i; T.dataset.ink = ink;
    choose({ from: Math.min(drag.from, i), to: Math.max(drag.from, i) }); $('#pick').hidden = true;
  }
  function pull() { if (!drag) return; const f = $('#frame').getBoundingClientRect(), d = drag.y > f.bottom - 6 ? 7 : drag.y < f.top + 6 ? -7 : 0; if (d && drag.moved) { scrollBy(0, d); reach(); } requestAnimationFrame(pull); }
  addEventListener('pointermove', e => { if (e.pointerType === 'pen') { if (e.buttons || drag) penAt = Date.now(); else if (tablet.matches) hover(e.target.i); } if (drag?.id === e.pointerId) { drag.x = e.clientX; drag.y = e.clientY; if (drag.fan) aim(drag.x, drag.y); else reach(); } });
  let over = null;
  function hover(i) { const w = i === undefined ? null : words[i]; if (w === over) return; over?.classList.remove('hov'); (over = w)?.classList.add('hov'); }      // the newer Pencils show where they will touch
  document.documentElement.addEventListener('pointerleave', () => hover());
  addEventListener('pointercancel', e => { if (drag?.id === e.pointerId) { clearTimeout(drag.hold); drag = null; delete T.dataset.ink; choose(null); } });
  addEventListener('pointerup', e => {
    if (drag?.id !== e.pointerId) return;
    const d = drag, i = d.from; drag = null; delete T.dataset.ink; swallow = true; setTimeout(() => swallow = false, 60); if (d.pen) penAt = Date.now(); clearTimeout(d.hold);
    if (d.fan) return void aim(d.x, d.y)?.click();                               // lifted on a tool: chosen; lifted in place: the fan stays open
    if (d.moved) { const { from, to } = pick; choose(null); if (ink === 'x') return erase(from, to); const m = stroke(from, to); return choose({ from: m.at, to: m.at + m.n - 1, id: m.id }, true); }
    if (i === undefined) return choose(null);
    const m = marks().filter(m => m.n && spot.get(m.id) <= i && i < spot.get(m.id) + m.n).at(-1);
    if (ink === 'x') return m && erase(spot.get(m.id), spot.get(m.id) + m.n - 1, m.id);
    if (m) choose({ from: spot.get(m.id), to: spot.get(m.id) + m.n - 1, id: m.id });
    else if (pick && !pick.id) choose({ from: Math.min(pick.from, i), to: Math.max(pick.to, i) });      // a second tap stretches the selection up to there
    else choose(sentence(i));
  });
  $('#reader').addEventListener('click', e => { if (swallow && $('#page').contains(e.target)) { swallow = false; e.stopPropagation(); e.preventDefault(); } else if (pick && $('#page').contains(e.target) && (e.target.i === undefined || !fingers())) choose(null); }, true);
  const cut = (m, from, to) => ({ ...m, at: from, n: to - from + 1, text: quote(from, to - from + 1), page: pageAt(from) });
  const ends = m => [spot.get(m.id), spot.get(m.id) + m.n - 1];
  // A stroke that touches a mark of the same colour makes it longer; notes are kept.
  function stroke(from, to) {
    const near = marks().filter(m => m.n && spot.get(m.id) >= 0 && m.color === ink && ends(m)[0] <= to && ends(m)[1] >= from).filter((m, i, l) => !m.ink || m === l.find(x => x.ink)), first = near.find(m => m.ink) || near.find(has) || near[0];      // two drawings are not joined
    if (!first) { const m = make(from, to - from + 1, ink); change([m]); return m; }
    const m = { ...cut(first, Math.min(from, ...near.map(m => ends(m)[0])), Math.max(to, ...near.map(m => ends(m)[1]))), note: near.map(m => m.note.trim()).filter(Boolean).join('\n') };
    change([...near.filter(x => x !== first).map(x => ({ ...x, gone: true })), m]); return m;
  }
  // The eraser removes the marking only where it passes. A mark with a note does not vanish in one stroke.
  function erase(from, to, only) {
    const l = []; let kept = false;
    for (const m of marks()) {
      if (!m.n || spot.get(m.id) < 0 || only && m.id !== only) continue;
      const [a, z] = ends(m); if (z < from || a > to) continue;
      if (a < from) { l.push(cut(m, a, from - 1)); if (z > to) l.push({ ...make(to + 1, z - to, m.color) }); } else if (z > to) l.push(cut(m, to + 1, z)); else if (has(m)) kept = true; else l.push({ ...m, gone: true });
    }
    if (l.length) change(l);
    if (kept) say('לסימון הזה יש הערה, ולכן הוא נשאר. אפשר למחוק אותו ברשימת ההערות.', 5000);
  }
  function mark(color) {
    const old = pick.id && marks().find(m => m.id === pick.id), m = old ? { ...old, color: color || old.color } : make(pick.from, pick.to - pick.from + 1, color || (ink === 'x' ? 'y' : ink));
    choose(null); if (!old || m.color !== old.color) change([m]); return m;
  }
  $('#pick').onclick = e => { const c = e.target.closest('[data-c]')?.dataset.c; if (c && pick) mark(c); };
  $('#picknote').onclick = () => pick && write(mark().id);
  $('#pickink').onclick = () => pick && byHand(mark().id);
  // Only these words, as they are in the book: no quotation marks, page or note.
  const passage = (from, to) => { let t = ''; for (let i = from; i <= to && words[i]; i++) t += (i === from ? '' : words[i].parentNode === words[i - 1].parentNode ? ' ' : '\n') + words[i].textContent; return t.split('\n').map(bare).join('\n'); };
  async function copyOnly(text) { try { await navigator.clipboard.writeText(text); say('הקטע הועתק', 1800); } catch (e) { note('copy: ' + e.message); say('ההעתקה לא הצליחה', 4000); } }
  $('#pickcopy').onclick = () => { if (!pick) return; const { from, to } = pick; choose(null); copyOnly(passage(from, to)); };
  $('#pickplay').onclick = () => { const i = pick?.from; choose(null); if (i !== undefined) playFrom(i); };
  $('#pickx').onclick = () => choose(null);
  $('#pickdel').onclick = () => { const m = marks().find(m => m.id === pick?.id); choose(null); if (m) change([{ ...m, gone: true }]); };
  showTools();

  // ---------- contents and search ----------
  const heads = () => [...T.querySelectorAll('.head')].map(p => ({ i: p.firstElementChild?.i, t: bare(p.textContent.trim()) })).filter(h => h.i !== undefined);
  function contents() {
    let l = heads(), last = 0; const at = here();
    const none = !l.length;
    if (none) l = words.flatMap((w, i) => { const p = pageAt(i); if (p === last) return []; last = p; return [{ i, t: quote(i, 9) + '…' }]; });
    const now = l.findLast(h => h.i <= at);
    $('#toc').replaceChildren(...(none && l.length ? [el('p', 'note', 'לא נמצאו כותרות, אז אלה העמודים.')] : []), ...l.map(h => { const b = el('button', 'go', h.t); b.append(el('small', '', 'עמוד ' + pageAt(h.i) + (h === now ? ' · אתה כאן' : ''))); if (h === now) { b.style.fontWeight = 600; b.setAttribute('aria-current', 'true'); } b.onclick = () => jump(h.i); return b; }));
    $('#toc [aria-current]')?.scrollIntoView({ block: 'center' });
  }
  const plain = t => t.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}\s]/gu, '').toLowerCase().trim();
  let findT;
  function search() {
    for (const e of T.querySelectorAll('.found')) e.classList.remove('found');
    const q = plain($('#findin').value).replace(/\s+/g, ' ');
    if (q.length < 2 || !book) { $('#hits').replaceChildren(); $('#findn').textContent = ''; return; }
    const starts = []; let text = '';
    for (const w of words) { starts.push(text.length); text += plain(w.textContent) + ' '; }
    const word = p => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; starts[m] <= p ? lo = m : hi = m - 1; } return lo; };
    const l = []; let n = 0;
    for (let p = text.indexOf(q); p >= 0; p = text.indexOf(q, p + q.length)) { n++; if (l.length < 200) l.push([word(p), word(p + q.length - 1)]); }
    $('#findn').textContent = !n ? 'לא נמצא.' : (n === 1 ? 'מקום אחד' : n + ' מקומות') + (n > l.length ? `, מוצגים ${l.length} הראשונים` : '');
    $('#hits').replaceChildren(...l.map(([a, z]) => { const b = el('button', 'go'), s = Math.max(0, a - 6); b.append(s ? '…' : '', quote(s, a - s) + ' ', el('mark', '', quote(a, z - a + 1)), ' ' + quote(z + 1, 8) + '…', el('small', '', 'עמוד ' + pageAt(a))); b.onclick = () => { for (const e of T.querySelectorAll('.found')) e.classList.remove('found'); for (let k = a; k <= z; k++) words[k]?.classList.add('found'); jump(a); }; return b; }));
  }
  $('#findin').oninput = () => { clearTimeout(findT); findT = setTimeout(search, 250); };

  // ---------- the original page ----------
  let own = null, seen = '', url = '';                                          // own: a page chosen by hand; otherwise the page being read
  async function source() {
    if (!reading() || !paned() || tab !== 'src' || !words.length) return;
    const n = own || pageAt(here()), p = book.pages[n - 1], k = book.id + '/' + p?.id, box = $('#srcbox');
    $('#srcprev').disabled = n <= 1; $('#srcnext').disabled = n >= book.pages.length; $('#srcnow').disabled = !own;
    if (k === seen) return;
    seen = k; $('#srcno').textContent = `עמוד ${n} מתוך ${book.pages.length}`;
    if (!p?.photo) { box.replaceChildren(el('p', 'note', 'לעמוד הזה אין צילום. בקבצי Word ו-EPUB נשמר רק הטקסט.')); return; }
    try {
      const u = await LOCAL.photo(p.id);
      if (seen !== k) return URL.revokeObjectURL(u);
      URL.revokeObjectURL(url); url = u; const i = new Image; i.alt = `העמוד המקורי, ${n}. נגיעה מגדילה`; i.src = u; box.classList.remove('big'); box.replaceChildren(i); box.scrollTop = 0;
      i.onclick = e => { const r = i.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height, b = box.getBoundingClientRect(); box.classList.toggle('big'); const s = i.getBoundingClientRect(); box.scrollBy(s.left + x * s.width - b.left - b.width / 2, s.top + y * s.height - b.top - b.height / 2); };
    } catch (e) { if (seen === k) { seen = ''; box.replaceChildren(el('p', 'note', e.message)); } }
  }
  const turnTo = d => { own = Math.min(book.pages.length, Math.max(1, (own || pageAt(here())) + d)); source(); };
  $('#srcprev').onclick = () => turnTo(-1); $('#srcnext').onclick = () => turnTo(1); $('#srcnow').onclick = () => { own = null; source(); };

  // ---------- notes for other apps ----------
  function groups() {                                                            // under the titles of the book, in the order of the text
    const h = heads(), out = [];
    for (const m of sorted()) { const i = spot.get(m.id), t = i < 0 ? '' : h.findLast(x => x.i <= i)?.t || ''; if (!out.length || out.at(-1).t !== t) out.push({ t, l: [] }); out.at(-1).l.push(m); }
    return out;
  }
  const drawn = m => m.ink ? '[הערה בכתב יד, מצורפת בייצוא ל-Word]' : '', noteOf = m => [m.note.trim(), drawn(m)].filter(Boolean).join('\n');
  const asText = () => [book.title, ...groups().map(g => [...(g.t ? [g.t] : []), ...g.l.map(m => m.n ? `• "${bare(m.text)}" (עמ' ${m.page})` + (noteOf(m) ? '\n   ← ' + noteOf(m).replace(/\n/g, '\n   ') : '') : `• ${noteOf(m)} (עמ' ${m.page})`)].join('\n'))].join('\n\n');
  const safe = t => String(t).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`), lines = t => safe(t).replace(/\n/g, '<br>'), PAPER = { y: '#f7e8ac', g: '#c4e5c1', b: '#c1dbf0', p: '#f4d0da' };
  const asHtml = () => `<div dir="rtl"><h1>${safe(book.title)}</h1>${groups().map(g => (g.t ? `<h2>${safe(g.t)}</h2>` : '') + g.l.map(m => m.n ? `<p><span style="background-color:${PAPER[m.color] || PAPER.y}">${safe(bare(m.text))}</span> (עמ' ${m.page})</p>${noteOf(m) ? `<ul><li>${lines(noteOf(m))}</li></ul>` : ''}` : `<ul><li>${lines(noteOf(m))} (עמ' ${m.page})</li></ul>`).join('')).join('')}</div>`;
  async function copied() {                                                      // with colours and titles where the device can, else as plain text
    const text = asText();
    try { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([asHtml()], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]); return true; } catch (e) { note('copy: ' + e.name); }
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { note('copy: ' + e.message); return false; }
  }
  const copy = async () => say(await copied() ? 'ההערות הועתקו' : 'ההעתקה לא הצליחה', 4000);
  // A window of its own, so that there is an answer to the tap and another way even where the device's share window does not open.
  let sent = null, sendUrl = '';
  async function sendOut(kind) {
    const word = kind === 'word', me = sent = {}, tell = t => { if (sent === me) $('#outstate').textContent = t; };
    $('#outname').textContent = word ? 'ייצוא ל-Word' : 'ייצוא ל-Notes'; $('#outshare').disabled = true; $('#outsave').hidden = true; tell('מכין…'); $('#out').showModal();
    try {
      const f = word ? await asWord() : null, data = word ? { files: [f] } : { text: asText() };
      if (sent !== me) return;
      if (word) { URL.revokeObjectURL(sendUrl); $('#outsave').href = sendUrl = URL.createObjectURL(f); $('#outsave').download = f.name; $('#outsave').hidden = false; }
      $('#outshare').disabled = false; tell(word ? 'הקובץ מוכן. שתף אותו ל-Word, או שמור אותו ופתח משם.' : 'שתף ובחר ב-Notes, או העתק והדבק בפתק.');
      $('#outshare').onclick = async () => { tell(`אם חלון השיתוף לא נפתח, השתמש ב${word ? 'שמירה' : 'העתקה'} כאן למטה.`); if (await hand(data, e => tell(`המכשיר לא פתח את חלון השיתוף${e ? ` (${e.name})` : ''}. השתמש ב${word ? 'שמירה או בהעתקה' : 'העתקה'}.`)) && sent === me) $('#out').close(); };
    } catch (e) { note('export: ' + e.message); tell('הייצוא נכשל: ' + e.message + '. אפשר לנסות להעתיק.'); }
    $('#outcopy').onclick = async () => tell(await copied() ? `ההערות הועתקו. פתח ${word ? 'את Word' : 'פתק חדש ב-Notes'} והדבק.` : 'ההעתקה לא הצליחה.');
  }
  $('#outsave').onclick = () => { note('export: saved'); $('#outstate').textContent = 'הקובץ נשלח לשמירה. חפש אותו באפליקציה Files, בתיקיית ההורדות.'; };
  $('#outclose').onclick = () => $('#out').close(); $('#out').onclose = () => { if (!$('#out').open) sent = null; };      // it may already be open again
  // other(why) runs when the device did not open its share window. It may also refuse at once as if the reader had closed it: nobody closes it that fast.
  async function hand(data, other) {
    const t = Date.now();
    try { if (!navigator.share || !(navigator.canShare?.(data) ?? true)) { note('share: not offered'); return other(); } await navigator.share(data); note('share: done'); return true; }
    catch (e) { const ms = Date.now() - t; note(`share: ${e.name} after ${ms} ms, ${e.message}`); if (e.name !== 'AbortError' || ms < 500) other(e); }
  }
  const saveAs = f => { const a = el('a'), u = URL.createObjectURL(f); a.href = u; a.download = f.name; a.hidden = true; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); };
  const fileName = t => (t || 'ספר').replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 60);
  async function asWord() {
    const id = book.id, pics = new Map; for (const m of marks()) if (m.ink) { const s = await INK.load(id, m).catch(() => null); if (s?.length) pics.set(m.id, { n: pics.size + 1, ...INK.png(s) }); }
    const x = t => t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), he = t => (t.match(/[א-ת]/g) || []).length >= (t.match(/[A-Za-z]/g) || []).length;
    const run = (t, rtl, pr = '') => `<w:r><w:rPr>${pr}${rtl ? '<w:rtl/>' : ''}</w:rPr>${t.split('\n').map(l => `<w:t xml:space="preserve">${x(l)}</w:t>`).join('<w:br/>')}</w:r>`;
    const p = (style, t, pr = '', more = '') => { const r = he(t); return `<w:p><w:pPr><w:pStyle w:val="${style}"/>${r ? '<w:bidi/>' : ''}</w:pPr>${run(t, r, pr)}${more ? run(more, true, '<w:color w:val="6B7564"/><w:sz w:val="18"/><w:szCs w:val="18"/>') : ''}</w:p>`; };
    const image = q => { const k = Math.min(5760, 7600000 / q.h), cx = Math.round(q.w * k), cy = Math.round(q.h * k), t = `כתב יד ${q.n}`, A = 'http://schemas.openxmlformats.org/drawingml/2006/'; return `<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="${A}wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${q.n}" name="${t}" descr="${t}"/><a:graphic xmlns:a="${A}main"><a:graphicData uri="${A}picture"><pic:pic xmlns:pic="${A}picture"><pic:nvPicPr><pic:cNvPr id="${q.n}" name="${t}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="ink${q.n}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`; };
    const FILL = { y: 'F9E7AD', g: 'C5E4C4', b: 'C2DBF2', p: 'F5D1DB' }, doc = [p('Title', book.title)];
    for (const g of groups()) {
      if (g.t) doc.push(p('Heading1', g.t));
      for (const m of g.l) { const page = ` (עמ' ${m.page})`, pic = pics.has(m.id) ? [image(pics.get(m.id))] : m.ink ? [p('ListBullet', '[כתב היד עוד לא הגיע למכשיר הזה]')] : []; if (!m.n) { doc.push(p('ListBullet', m.note.trim() || 'כתב יד', '', page), ...pic); continue; } doc.push(p('Quote', bare(m.text), `<w:shd w:val="clear" w:color="auto" w:fill="${FILL[m.color] || FILL.y}"/>`, page)); if (m.note.trim()) doc.push(p('ListBullet', m.note.trim())); doc.push(...pic); }
    }
    const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PKG = 'http://schemas.openxmlformats.org/package/2006/';
    const style = (id, name, ppr, rpr) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`, big = n => `<w:b/><w:bCs/><w:sz w:val="${n}"/><w:szCs w:val="${n}"/>`;
    const z = ZIP.maker();
    z.add('[Content_Types].xml', `${HEAD}<Types xmlns="${PKG}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="${TYPE}document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${TYPE}styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${TYPE}numbering+xml"/></Types>`);
    z.add('_rels/.rels', `${HEAD}<Relationships xmlns="${PKG}relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`);
    z.add('word/_rels/document.xml.rels', `${HEAD}<Relationships xmlns="${PKG}relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/>${[...pics.values()].map(q => `<Relationship Id="ink${q.n}" Type="${REL}/image" Target="media/ink${q.n}.png"/>`).join('')}</Relationships>`);
    for (const q of pics.values()) z.add(`word/media/ink${q.n}.png`, q.bytes);
    z.add('word/styles.xml', `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:bidi="he-IL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${style('Title', 'Title', '<w:spacing w:after="240"/>', big(40))}${style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/>', big(30))}${style('Quote', 'Quote', '<w:spacing w:before="160" w:after="80"/>', '')}${style('ListBullet', 'List Bullet', '<w:numPr><w:numId w:val="1"/></w:numPr>', '')}</w:styles>`);
    z.add('word/numbering.xml', `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="500" w:hanging="300"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`);
    z.add('word/document.xml', `${HEAD}<w:document ${NS}><w:body>${doc.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1304" w:right="1304" w:bottom="1304" w:left="1304" w:header="708" w:footer="708" w:gutter="0"/><w:bidi/></w:sectPr></w:body></w:document>`);
    const type = TYPE + 'document';
    return new File([z.done(type)], fileName('הערות - ' + book.title) + '.docx', { type });
  }
  $('#tonotes').onclick = () => sendOut('notes');
  $('#toword').onclick = () => sendOut('word');
  $('#tocopy').onclick = copy;

  // ---------- a book to another device and back ----------
  let sound = true, ready = null, moving = 0;
  const reset = () => { ready = null; moving++; $('#movego').disabled = false; $('#movego').textContent = 'הכן את הקובץ'; $('#movestate').textContent = ''; $('#movesound').disabled = false; $('#movesound').textContent = sound ? 'כלולות' : 'לא כלולות'; $('#movesound').setAttribute('aria-pressed', sound); };
  let moved = null; every('.moveopen', s => { moved = s.files[0]; reset(); $('#move').showModal(); });
  $('#moveclose').onclick = () => $('#move').close(); $('#move').onclose = reset;
  $('#movesound').onclick = () => { sound = !sound; reset(); };
  $('#movego').onclick = async () => {
    if (ready) return hand({ files: [ready] }, () => saveAs(ready));             // a second tap: sharing is allowed only right after one
    const b = moved, me = ++moving, say = t => { if (me === moving) $('#movestate').textContent = t; };
    $('#movego').disabled = $('#movesound').disabled = true; say('מכין…');
    try {
      const f = await LOCAL.pack(b.id, { sound, place: { at: +store('at-' + b.id) || 0, pg: +store('pg-' + b.id) || 0 } }, (k, n) => k % 5 || say(`מכין: ${k} מתוך ${n}`));
      if (me !== moving) return;
      ready = new File([f], fileName(b.title) + '.zip', { type: 'application/zip' });
      $('#movego').textContent = 'שתף את הקובץ'; say(`הקובץ מוכן, ${Math.max(1, Math.round(f.size / 1048576))} MB.`);
    } catch (e) { note('pack: ' + e.message); say(e.message || 'הקובץ לא הוכן'); } finally { if (me === moving) $('#movego').disabled = $('#movesound').disabled = false; }
  };
  $('#movein').onclick = e => { e.target.value = ''; picking = true; }; $('#movein').addEventListener('cancel', () => picking = false);
  $('#movein').onchange = async e => { $('#shelfmenu').close();
    const f = e.target.files[0]; picking = false; if (!f) return;
    sending++; say('מוסיף את הספר…');
    try {
      const r = await LOCAL.unpack(f, (k, n) => k % 5 || say(`מוסיף את הספר: ${k} מתוך ${n}`));
      if (r.fresh && r.place) { store('at-' + r.id, Math.floor(+r.place.at) || 0); if (+r.place.pg) store('pg-' + r.id, Math.floor(+r.place.pg)); }
      if (!book) await CHAPTERS.refresh(); say(r.fresh ? `"${r.title}" נוסף למדף` : `"${r.title}" כבר כאן. הסימונים וההערות משני המכשירים חוברו.`, 6000);
    } catch (x) { fail(x); } finally { sending--; }
  };

  // ---------- keyboard ----------
  addEventListener('keydown', e => {
    if (!reading() || !tablet.matches || document.querySelector('dialog[open]')) return;
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ' && !e.shiftKey && !/INPUT|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); if (INK.on) INK.undo(); else undo(); return; }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyC' && pick && !String(getSelection()) && !/INPUT|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); $('#pickcopy').click(); return; }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyF' && !focused()) { e.preventDefault(); pane(true, 'find'); $('#findin').focus(); $('#findin').select(); return; }
    if (e.key === 'Escape') { if (e.defaultPrevented) return; if (/INPUT|TEXTAREA/.test(e.target.tagName)) e.target.blur(); else if (study.esc()) {} else if (marking && !focused()) mode(false); return; }
    if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA/.test(e.target.tagName) || !words.length) return;
    if (e.code === 'ArrowRight') { e.preventDefault(); $('#again').click(); }
    if (e.code === 'ArrowLeft') { e.preventDefault(); const { to } = sentence(cur); if (words[to + 1]) playFrom(to + 1); }
    if (focused()) return;
    if (e.code === 'KeyM') { const s = pick || sentence(cur); choose(s); mark(); say('המשפט סומן', 1500); }
    if (e.code === 'KeyN') { e.preventDefault(); pane(true, 'notes'); $('#point').focus(); }
  });

  // ---------- what the reading screen tells ----------
  let shownBook = '', count = 0;
  study.drawn = () => {
    if (words[0] && words[0].fresh === undefined) words[0].fresh = true;         // the words were drawn anew
    paint();
    if (book.id !== shownBook || words.length !== count) { shownBook = book.id; count = words.length; listed = ''; if (paned() && tab === 'toc') contents(); }
    list();
    if (tab === 'src') source();
  };
  study.leave = () => { close(); INK.close(); clearTimeout(waitT); flush(); if (pick || marking) mode(false); done.length = 0; dismissed = false; hover(); $('#ret').hidden = $('#goon').hidden = true; own = null; seen = ''; shownBook = ''; painted = ''; listed = ''; $('#findin').value = ''; $('#hits').replaceChildren(); $('#findn').textContent = ''; $('#marks').replaceChildren(); $('#toc').replaceChildren(); $('#srcbox').replaceChildren(); if (!wide.matches) pane(false); };
  const shown = show; show = v => { shown(v); if (v === 'reader' && book) requestAnimationFrame(() => { list(true); if (tab === 'toc' && paned()) contents(); source(); }); };
})();

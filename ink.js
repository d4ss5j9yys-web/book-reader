// Notes written by hand with the Pencil. A drawing is a list of strokes, 1000 units wide, kept as a file of the book beside the note it belongs to.
const INK = (() => {
  const WIDE = 1000, TALL = 3000, INKS = { k: '#1d2b18', b: '#1f5fa8', r: '#b3261e' }, cache = new Map, pad = $('#inkpad'), roll = $('#inkroll'), paper = $('#inkpaper'), g = paper.getContext('2d');
  const dark = matchMedia('(prefers-color-scheme:dark)'), tint = (c, out) => out || !dark.matches ? INKS[c] || INKS.k : { k: '#e7eddf', b: '#8fc0f2', r: '#f2a097' }[c] || '#e7eddf';
  const keyOf = (book, m) => `${book}_ink_${m.id}_${m.ink}`;
  // p: x, y and thickness, one after the other. Smooth curves through the middles between the points.
  function draw(g, s, from = 0) {
    const p = s.p, n = p.length / 3; g.strokeStyle = g.fillStyle = s.color; g.lineCap = g.lineJoin = 'round';
    if (n === 1) { g.beginPath(); g.arc(p[0], p[1], p[2] / 20, 0, 7); g.fill(); return; }
    for (let i = Math.max(1, from); i < n; i++) {
      const [ax, ay, , bx, by, bw] = p.slice(3 * i - 3, 3 * i + 3), last = i === n - 1, px = i > 1 ? (p[3 * i - 6] + ax) / 2 : ax, py = i > 1 ? (p[3 * i - 5] + ay) / 2 : ay;
      g.lineWidth = bw / 10; g.beginPath(); g.moveTo(px, py); g.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2); if (last) g.lineTo(bx, by); g.stroke();
    }
  }
  function bounds(l) { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const s of l) for (let i = 0; i < s.p.length; i += 3) { a = Math.min(a, s.p[i]); c = Math.max(c, s.p[i]); b = Math.min(b, s.p[i + 1]); d = Math.max(d, s.p[i + 1]); } return { x: a - 10, y: b - 10, w: c - a + 20, h: d - b + 20 }; }
  // Only the written part of the paper, on a canvas of its own.
  function picture(l, scale, out) {
    const c = document.createElement('canvas'), b = bounds(l), g = c.getContext('2d');
    c.width = Math.ceil(b.w * scale); c.height = Math.ceil(b.h * scale);
    if (out) { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
    g.scale(scale, scale); g.translate(-b.x, -b.y); for (const s of l) draw(g, { p: s.p, color: tint(s.c, out) });
    return Object.assign(c, { units: b });
  }
  async function load(book, m) {
    const k = keyOf(book, m);
    if (!cache.has(k)) { const f = await LOCAL.file(k); if (!f) return null; const d = JSON.parse(new TextDecoder().decode(f)); cache.set(k, d.strokes.filter(s => Array.isArray(s.p) && s.p.length >= 3 && s.p.length % 3 === 0 && s.p.every(Number.isFinite))); }
    return cache.get(k);
  }
  const png = l => { const c = picture(l, 2, true), t = atob(c.toDataURL('image/png').split(',')[1]); return { bytes: Uint8Array.from(t, x => x.charCodeAt(0)), ...c.units }; };

  // ---------- the paper ----------
  let on = null, strokes = [], past = [], now = null, tool = 'k', scale = 1, height = 0, dirty = false, penAt = 0, saveT;
  function size(h) { height = Math.min(TALL, Math.max(h, height)); const r = Math.min(3, devicePixelRatio || 1), w = roll.clientWidth; scale = w / WIDE; paper.style.height = height * scale + 'px'; paper.width = w * r; paper.height = height * scale * r; g.setTransform(scale * r, 0, 0, scale * r, 0, 0); all(); }
  function all() { g.clearRect(0, 0, WIDE, height); for (const s of strokes) draw(g, { p: s.p, color: tint(s.c) }); }
  function show() { for (const b of $('#inktools').querySelectorAll('[data-i]')) b.setAttribute('aria-pressed', b.dataset.i === tool); $('#inkundo').disabled = !past.length; $('#inkshare').disabled = !strokes.length; }
  const changed = l => { past.push(strokes); if (past.length > 100) past.shift(); strokes = l; dirty = true; clearTimeout(saveT); saveT = setTimeout(save, 15000); show(); };
  // done(strokes) keeps the drawing; it is called when the paper is closed, and now and then while writing.
  function open(title, l, done) {
    if (on) close();
    on = { done }; strokes = l || []; past = []; dirty = false; height = 0; if (tool === 'x') tool = 'k';
    $('#inktitle').textContent = title; pad.hidden = false; const b = strokes.length ? bounds(strokes) : { y: 0, h: 0 };
    size(Math.max(b.y + b.h + 200, roll.clientHeight / (roll.clientWidth / WIDE))); roll.scrollTop = 0; show();
  }
  function save() { clearTimeout(saveT); if (!on || !dirty) return; dirty = false; on.done(strokes); }
  function close() { if (!on) return; if (now) end(); save(); on = null; pad.hidden = true; }
  const finger = () => store('pencil') !== '1';
  const point = e => { const r = paper.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / scale), Math.round((e.clientY - r.top) / scale)]; };
  const thick = e => Math.round(e.pointerType === 'pen' ? 16 + 34 * (e.pressure || .3) : 32);
  paper.addEventListener('touchstart', e => { if (!e.cancelable) return; for (const t of e.changedTouches) if (t.touchType === 'stylus' || finger() && e.touches.length === 1 || now?.pen) return e.preventDefault(); }, { passive: false });
  paper.onpointerdown = e => {
    const pen = e.pointerType === 'pen';
    if (pen) { penAt = Date.now(); store('pencil', 1); } else if (e.pointerType === 'touch' && (!finger() || Date.now() - penAt < 400)) return;
    if (!e.isPrimary || e.button > 0 && e.button !== 5 || now || !on) return;
    e.preventDefault(); try { paper.setPointerCapture(e.pointerId); } catch {}
    const rub = tool === 'x' || e.button === 5 || !!(e.buttons & 32), [x, y] = point(e);
    now = { id: e.pointerId, pen, rub, s: { c: tool, p: [x, y, thick(e)] }, from: strokes, x, y };
    if (rub) wipe(x, y); else draw(g, { p: now.s.p, color: tint(tool) });
  };
  paper.onpointermove = e => {
    if (now?.id !== e.pointerId) return;
    if (now.pen) penAt = Date.now();
    const l = e.getCoalescedEvents?.(), before = now.s.p.length / 3;
    for (const q of l?.length ? l : [e]) {
      const [x, y] = point(q);
      if (now.rub) { wipe(x, y); continue; }
      const p = now.s.p, n = p.length;
      if (Math.hypot(x - p[n - 3], y - p[n - 2]) >= 2) p.push(x, y, Math.round(.6 * p[n - 1] + .4 * thick(q)));      // no sudden jumps of thickness
    }
    if (!now.rub && now.s.p.length / 3 > before) draw(g, { p: now.s.p, color: tint(tool) }, before);
  };
  function wipe(x, y) {                                                          // the eraser takes whole strokes, also between two reports of a fast hand
    const x0 = now.x, y0 = now.y, d = Math.max(1, Math.ceil(Math.hypot(x - x0, y - y0) / 8)); now.x = x; now.y = y;
    const hit = s => { for (let k = 0; k <= d; k++) { const a = x0 + (x - x0) * k / d, b = y0 + (y - y0) * k / d; for (let i = 0; i < s.p.length; i += 3) { const cx = s.p[i], cy = s.p[i + 1], ex = s.p[i + 3] ?? cx, ey = s.p[i + 4] ?? cy, q = (ex - cx) ** 2 + (ey - cy) ** 2, t = q ? Math.max(0, Math.min(1, ((a - cx) * (ex - cx) + (b - cy) * (ey - cy)) / q)) : 0; if (Math.hypot(cx + t * (ex - cx) - a, cy + t * (ey - cy) - b) < 12) return true; } } return false; };
    const l = strokes.filter(s => !hit(s)); if (l.length < strokes.length) { strokes = l; all(); }
  }
  function end() {
    const d = now; now = null;
    if (d.pen) penAt = Date.now();
    if (d.rub) { if (strokes !== d.from) { const l = strokes; strokes = d.from; changed(l); } return; }
    changed([...strokes, d.s]);
    const low = Math.max(...d.s.p.filter((_, i) => i % 3 === 1)); if (low > height - 120 && height < TALL) size(height + 250);      // the paper grows with the writing
  }
  paper.onpointerup = paper.onpointercancel = e => { if (now?.id === e.pointerId) end(); };
  const undo = () => { if (past.length) { strokes = past.pop(); dirty = true; all(); show(); } };
  $('#inktools').onclick = e => { const i = e.target.closest('[data-i]')?.dataset.i; if (i) { tool = i; show(); } };
  $('#inkundo').onclick = undo; $('#inkdone').onclick = close;
  addEventListener('resize', () => { if (on) requestAnimationFrame(() => size(0)); }); dark.addEventListener('change', () => on && all());
  document.addEventListener('visibilitychange', () => document.hidden && save()); addEventListener('pagehide', save);
  return { open, close, undo, load, picture, png, keyOf, cache, get on() { return !!on; }, get strokes() { return strokes; } };
})();

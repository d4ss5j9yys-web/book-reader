// How the app looks: a colour family, light or dark, the letters, and inside a book the colours of its cover.
// Every colour in index.html is made from two hues (--h for the room, --ah for the accent) and their strength (--k, --ak); lightness is fixed there, so any hue stays readable.
const LOOK = (() => {
  const root = document.documentElement, night = matchMedia('(prefers-color-scheme:dark)');
  const get = k => { try { return localStorage.getItem(k); } catch { return null; } }, put = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const FAMILY = { garden: ['גינה', 132, 1, 152, 1], paper: ['נייר', 82, 1.25, 45, 1.25], sea: ['ים', 235, .95, 245, 1.2], clean: ['נקי', 250, .12, 255, 1.6], mono: ['שחור־לבן', 0, 0, 0, 0, -.25] };      // the last number, --al: how much stronger than usual the accent is, where it has no hue to stand out by
  const SETS = { look: Object.keys(FAMILY), mode: ['auto', 'light', 'dark'], tint: ['1', '0'], face: ['david', 'heebo'], lead: ['normal', 'tight', 'wide'] };      // the first is the default
  const NAMES = ['--h', '--k', '--ah', '--ak', '--al'];
  const LEAD = { tight: 1.55, normal: 1.78, wide: 2.1 };
  const value = k => { const v = get(k); return SETS[k].includes(v) ? v : SETS[k][0]; };
  let coat = null, turn = 0, worn = '';                                          // coat: the colours of the open book

  const dark = () => value('mode') === 'dark' || value('mode') === 'auto' && night.matches;
  function draw() {
    const c = value('tint') === '1' && coat || FAMILY[value('look')].slice(1), s = root.style;
    NAMES.forEach((n, i) => s.setProperty(n, c[i] ?? 0));
    root.toggleAttribute('data-dark', dark());
    s.setProperty('--lead', LEAD[value('lead')]);
    if (value('face') === 'heebo') s.setProperty('--book', 'Heebo,"Arial Hebrew",system-ui,sans-serif'); else s.removeProperty('--book');
    const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');      // the bar above the page wants a plain colour
    g.fillStyle = getComputedStyle(root).getPropertyValue('--room'); g.fillRect(0, 0, 1, 1);
    document.querySelector('meta[name=theme-color]').content = '#' + [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map(x => x.toString(16).padStart(2, '0')).join('');
    dispatchEvent(new Event('look'));
  }
  function set(k, v) { if (!SETS[k]?.includes(v)) return false; put(k, v); draw(); return true; }

  // ---------- the colours of a cover ----------
  function lch(r, g, b) {
    const f = x => (x /= 255) <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; r = f(r); g = f(g); b = f(b);
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    const x = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, y = .0259040371 * l + .7827717662 * m - .808675766 * s;
    return { l: .2104542553 * l + .793617785 * m - .0040720468 * s, c: Math.hypot(x, y), h: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 };
  }
  const apart = (a, b) => Math.abs((a - b + 540) % 360 - 180);
  // dots: [r, g, b, weight]. The strongest hue dresses the room; a second one that is truly different becomes the accent.
  function mix(dots) {
    const bins = Array.from({ length: 24 }, () => ({ w: 0, c: 0, x: 0, y: 0 })); let all = 0;
    for (const [r, g, b, n] of dots) {
      const p = lch(r, g, b); all += n; if (p.c < .035 || p.l < .16) continue;
      const w = n * Math.min(p.c, .16), k = bins[Math.floor(p.h / 15) % 24], a = p.h * Math.PI / 180; k.w += w; k.c += w * p.c; k.x += w * Math.cos(a); k.y += w * Math.sin(a);
    }
    const peak = ok => { let best = null; bins.forEach((_, i) => { const n = [bins[(i + 23) % 24], bins[i], bins[(i + 1) % 24]], t = n.reduce((s, b) => ({ w: s.w + b.w, c: s.c + b.c, x: s.x + b.x, y: s.y + b.y })), h = (Math.atan2(t.y, t.x) * 180 / Math.PI + 360) % 360; if (t.w && ok(h) && t.w > (best?.w || 0)) best = { w: t.w, c: t.c / t.w, h }; }); return best; };
    const a = peak(() => true); if (!a || a.w < all * .003) return [250, .1, 250, .25];      // a cover in black and white
    const b = peak(h => apart(h, a.h) >= 50), two = b && b.w > a.w * .08 ? b : a, r = Math.round, ah = two.h > 68 && two.h < 112 ? 62 : two.h;      // a dark yellow looks muddy; copper is what a gold cover means
    return [r(a.h), +Math.min(1.1, Math.max(.6, a.c / .075)).toFixed(2), r(ah), +Math.min(1.5, Math.max(.8, two.c / .08)).toFixed(2)];
  }
  const hex = (s, n) => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)).concat(n);
  async function ofPicture(url) {
    const i = new Image; i.src = url; await i.decode();
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 60 }), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0, 40, 60);
    const d = g.getImageData(0, 0, 40, 60).data, out = []; for (let k = 0; k < d.length; k += 4) out.push([d[k], d[k + 1], d[k + 2], 1]);
    return mix(out);
  }
  // key says which cover this is, so the same one is never worked out twice in a row. pic: a promise of the picture's address, when the cover is a picture.
  async function wear(key, drawn, pic) {
    if (worn === key) return; worn = key; const me = ++turn; let c;
    if (pic) try { c = await ofPicture(await pic); } catch {}
    if (me !== turn) return;
    coat = c || mix([hex(drawn.bg, 80), hex(drawn.z, 20)]); draw();
  }
  // The colours of another book, for one element that carries the class .wear, while the screen itself keeps its own.
  async function lend(e, drawn, pic) {
    let c = null; const me = e.lent = {};
    if (value('tint') === '1') { c = mix([hex(drawn.bg, 80), hex(drawn.z, 20)]); if (pic) try { c = await ofPicture(await pic); } catch {} }
    if (e.lent === me) NAMES.forEach((n, i) => c ? e.style.setProperty(n, c[i] ?? 0) : e.style.removeProperty(n));
  }
  function off() { turn++; worn = ''; if (coat) { coat = null; draw(); } }

  night.addEventListener('change', draw); draw();
  return { FAMILY, SETS, value, set, wear, lend, off, dark, mix, get dressed() { return !!coat && value('tint') === '1'; } };
})();

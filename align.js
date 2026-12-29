// Finds when each word is said, on the phone itself. A port of train.py: same features, same letter model (model.json), same search.
const SR = 16000, HOP = 320, N = 512, NMEL = 26, NCEP = 13, K = 2;
let model;

// 24 kHz -> 16 kHz (up 2, down 3) with a windowed-sinc low-pass
function to16k(x) {
  const c = 72, taps = new Float32Array(2 * c + 1);
  for (let i = 0; i < taps.length; i++) {
    const t = i - c, w = .5 + .5 * Math.cos(Math.PI * t / (c + 1));
    taps[i] = (t ? Math.sin(Math.PI * t / 3) / (Math.PI * t / 3) : 1) * w * 2 / 3;
  }
  const n = Math.floor(x.length * 2 / 3), y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 3;                                             // position on the 48 kHz line, where input k sits at 2k
    let s = 0;
    for (let k = Math.max(0, Math.ceil((p - c) / 2)), e = Math.min(x.length - 1, Math.floor((p + c) / 2)); k <= e; k++) s += x[k] * taps[p - 2 * k + c];
    y[i] = s;
  }
  return y;
}

function features(x) {
  const T = 1 + Math.max(0, Math.floor((x.length - N) / HOP)), bins = N / 2 + 1, top = 2595 * Math.log10(1 + 7600 / 700);
  const mel = [...Array(NMEL + 2)].map((_, i) => 700 * (10 ** (top * i / (NMEL + 1) / 2595) - 1) / SR * N);
  const bank = [...Array(NMEL)].map((_, m) => {
    const [l, c, r] = mel.slice(m, m + 3), o = [];
    for (let k = 0; k < bins; k++) { const v = Math.min((k - l) / (c - l), (r - k) / (r - c)); if (v > 0) o.push([k, v]); }
    return o;
  });
  const win = Float64Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N));
  const dct = [...Array(NCEP)].map((_, j) => Float64Array.from({ length: NMEL }, (_, m) => Math.cos(Math.PI / NMEL * (m + .5) * j)));
  const rev = new Uint16Array(N), cos = new Float64Array(N / 2), sin = new Float64Array(N / 2), bits = Math.log2(N);
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i >> b & 1) r |= 1 << (bits - 1 - b); rev[i] = r; }
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = -Math.sin(2 * Math.PI * i / N); }
  const c = new Float64Array(T * NCEP), re = new Float64Array(N), im = new Float64Array(N), lm = new Float64Array(NMEL);
  for (let t = 0; t < T; t++) {
    const o = t * HOP;
    im.fill(0);
    for (let i = 0; i < N; i++) { const q = o + i, v = q < x.length ? x[q] - (q ? .97 * x[q - 1] : 0) : 0; re[rev[i]] = v * win[i]; }
    for (let L = 2; L <= N; L *= 2) {
      const h = L / 2, st = N / L;
      for (let i = 0; i < N; i += L) for (let k = 0; k < h; k++) {
        const wr = cos[k * st], wi = sin[k * st], a = i + k, b = a + h, r = re[b] * wr - im[b] * wi, m = re[b] * wi + im[b] * wr;
        re[b] = re[a] - r; im[b] = im[a] - m; re[a] += r; im[a] += m;
      }
    }
    for (let m = 0; m < NMEL; m++) { let s = 0; for (const [k, v] of bank[m]) s += v * (re[k] * re[k] + im[k] * im[k]); lm[m] = Math.log(s + 1e-6); }
    for (let j = 0; j < NCEP; j++) { let s = 0; for (let m = 0; m < NMEL; m++) s += lm[m] * dct[j][m]; c[t * NCEP + j] = s; }
  }
  for (let j = 0; j < NCEP; j++) {
    let s = 0, q = 0;
    for (let t = 0; t < T; t++) s += c[t * NCEP + j];
    s /= T;
    for (let t = 0; t < T; t++) q += (c[t * NCEP + j] - s) ** 2;
    q = Math.sqrt(q / T) + 1e-6;
    for (let t = 0; t < T; t++) c[t * NCEP + j] = (c[t * NCEP + j] - s) / q;
  }
  const D = 2 * NCEP, F = new Float32Array(T * D);
  for (let t = 0; t < T; t++) for (let j = 0; j < NCEP; j++) {
    F[t * D + j] = c[t * NCEP + j];
    F[t * D + NCEP + j] = c[Math.min(t + 2, T - 1) * NCEP + j] - c[Math.max(t - 2, 0) * NCEP + j];
  }
  return { F, T, D };
}

const LAST = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };
function letters(word) {
  const w = [...word.toLowerCase().replace(/[\u0591-\u05c7]/g, '')].filter(c => /[א-תa-z0-9]/.test(c)).map(c => LAST[c] || c);
  if (!w.length) return ['?'];
  return w.flatMap((c, i) => /\d/.test(c) ? ['?', '?', '?'] : [c + (i === 0 ? '^' : i === w.length - 1 && 'היואעת'.includes(c) ? '$' : '')]);
}

// English has a model of its own (model.en): groups of letters that make one sound, and numbers and initials as they are spoken.
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), TENS = '_ _ twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const NAMES = { a: 'ay', b: 'bee', c: 'see', d: 'dee', e: 'ee', f: 'ef', g: 'jee', h: 'aych', i: 'eye', j: 'jay', k: 'kay', l: 'el', m: 'em', n: 'en', o: 'oh', p: 'pee', q: 'kyoo', r: 'ar', s: 'es', t: 'tee', u: 'yoo', v: 'vee', w: 'dubleyoo', x: 'eks', y: 'wy', z: 'zee' };
function number(n) {
  const h = Math.floor(n / 100), t = n % 100;
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ONES[n % 10] : '');
  if ((n >= 1100 && n < 2000) || (n >= 2010 && n < 2100)) return number(h) + (t ? (t < 10 ? 'oh' : '') + number(t) : 'hundred');
  if (n < 1000) return ONES[h] + 'hundred' + (t ? number(t) : '');
  if (n < 1e6) return number(Math.floor(n / 1000)) + 'thousand' + (n % 1000 ? number(n % 1000) : '');
  return 'onemillion';
}
function sounds(word) {
  const out = [];
  word = word.replace(/(?<=\d),(?=\d{3})/g, '');
  for (const m of word.matchAll(/\d+|[A-Za-z]+(?:['’][a-z]+)?/g)) {
    let w = m[0];
    if (/^\d/.test(w)) w = w[0] === '0' || w.length > 6 || word[m.index - 1] === '.' ? [...w].map(c => ONES[c]).join('') : number(+w);
    else if (w.length > 1 && w === w.toUpperCase() && !/[AEIOUY]/.test(w)) w = [...w.toLowerCase()].map(c => NAMES[c] || '').join('');
    w = w.replace(/['’]/g, '').toLowerCase().replace(/^wr/, 'r').replace(/^kn/, 'n');
    if (/[aeiouy].*[^aeiouy]e$/.test(w)) w = w.slice(0, -1); else if (/[aeiouy].*[^aeiouytd]ed$/.test(w)) w = w.slice(0, -2) + 'd';
    const u = (w.match(/tion|sion|tch|igh|sh|ch|th|ph|wh|ck|ng|qu|ee|ea|oo|ou|ow|oi|oy|ai|ay|au|aw|ew|ie|er|ar|or|ir|ur|([bdfglmnprst])\1|[a-z]/g) || []).map(x => x[0] !== x[1] || x === 'ee' || x === 'oo' ? x : x[0]);
    u.forEach((c, i) => out.push(c + (c.length > 1 ? '' : !i ? '^' : i === u.length - 1 ? '$' : '')));
  }
  return out.length ? out : ['?'];
}
const english = words => { const t = words.join(''); return (t.match(/[A-Za-z]/g) || []).length > (t.match(/[א-ת]/g) || []).length; };

// Google's voices sometimes add a loud noise or a stray syllable before the first word or after the last. What is not one of the words is found by the search itself:
// the text must fit in the sound without that part as well as it does with it. Returns the quiet places near an end, in frames, as [start, end].
function quiets(x, T) {
  const db = new Float64Array(T), out = [];
  for (let t = 0; t < T; t++) { let e = 0; for (let k = 0; k < HOP; k++) { const v = x[t * HOP + k] || 0; e += v * v; } db[t] = 10 * Math.log10(e / HOP + 1e-9); }
  const loud = db.slice().sort()[Math.floor(.9 * T)] || 0;
  for (let t = 0; t < T; t++) if (db[t] < loud - 30) { let u = t; while (u < T && db[u] < loud - 30) u++; if (u - t >= 4) out.push([t, u]); t = u; }
  return { list: out, sound: (a, b) => { let n = 0; for (let t = Math.max(0, a); t < Math.min(T, b); t++) if (db[t] >= loud - 30) n++; return n; } };
}
const spoken = w => 25 * (w.match(/\d/g) || []).length;                          // a number takes longer to say than its letters show

function times(pcm, words, voice) {
  const en = english(words), low = to16k(pcm), { F, T, D } = features(low), M = en ? model.en : model[voice], units = en ? sounds : letters;
  const names = ['_'], first = [], skip = [1];
  for (const w of words) {
    first.push(names.length);
    for (const l of units(w)) for (let k = 0; k < K; k++) { names.push(l + k); skip.push(0); }
    names.push('_'); skip.push(1);
  }
  const keys = [...new Set(names)], at = new Map(keys.map((k, i) => [k, i])), id = Uint16Array.from(names, n => at.get(n)), S = names.length, Q = keys.length;
  const G = keys.map(k => { const [mu, v] = M[k] || M['?' + k.at(-1)]; return { mu, iv: v.map(x => 1 / x), c: v.reduce((s, x) => s - .5 * Math.log(x), 0) }; });
  const back = new Uint8Array(T * S), e = new Float64Array(Q), E = new Float32Array(T * Q), done = new Float64Array(T).fill(-1e30), tail = new Uint8Array(T);
  let s = new Float64Array(S).fill(-1e30), n = new Float64Array(S);
  for (let t = 0; t < T; t++) {
    for (let q = 0; q < Q; q++) {
      const { mu, iv, c } = G[q];
      let v = 0;
      for (let j = 0; j < D; j++) { const d = F[t * D + j] - mu[j]; v += d * d * iv[j]; }
      E[t * Q + q] = e[q] = c - .5 * v;
    }
    if (!t) { s[0] = e[id[0]]; s[1] = e[id[1]]; continue; }
    for (let j = 0, o = t * S; j < S; j++) {
      let b = s[j], w = 0;
      if (j > 0 && s[j - 1] > b) { b = s[j - 1]; w = 1; }
      if (j > 1 && skip[j - 1] && s[j - 2] > b) { b = s[j - 2]; w = 2; }
      n[j] = b + e[id[j]]; back[o + j] = w;
    }
    [s, n] = [n, s];
    tail[t] = s[S - 1] >= s[S - 2] ? 1 : 2; done[t] = s[S - tail[t]];
  }
  const trace = (t, j) => { const p = new Uint16Array(t + 1); for (; t >= 0; t--) { p[t] = j; j -= back[t * S + j]; } return p; };
  const score = done[T - 1] / T, { list, sound } = quiets(low, T);
  let path = trace(T - 1, S - tail[T - 1]), from = 0, to = T;
  if (words.length > 3 && T > 100) {
    const so = new Float64Array(T + 1);                                          // how well the whole path fits up to each frame
    for (let t = 0; t < T; t++) so[t + 1] = so[t] + E[t * Q + id[path[t]]];
    // The words next to a cut must also get a natural length, compared with the rest of this recording. English fits less sharply, so there a doubt leaves the sound as it is.
    const SLACK = en ? 12 : 60, LEAST = en ? .8 : .6, after = i => (first[i + 1] ?? S) - 1, size = i => (after(i) - first[i]) / K;
    const count = (p, i) => { let n = 0; for (const j of p) if (j >= first[i] && j < after(i)) n++; return n; };
    const len = new Float64Array(words.length), inside = new Int32Array(S).fill(-1);
    words.forEach((_, i) => inside.fill(i, first[i], after(i)));
    for (const j of path) if (inside[j] >= 0) len[inside[j]]++;
    const rate = len.map((n, i) => n / size(i)).sort()[words.length >> 1];
    const natural = (p, i, k) => count(p, i) >= LEAST * rate * size(i) && count(p, i) + count(p, k) >= LEAST * rate * (size(i) + size(k));
    // A short sound right after a short quiet is the release of the word's own last letter.
    const own = ([a, b], next) => b - a < 8 && next - b < 10 && sound(next, T) < 2;
    // After the last word
    const near = first[words.length - 3], least = path.findIndex(j => j >= near) + spoken(words.slice(-3).join(''));
    const cut = list.find(([a, b], i) => a > least && a > T - 750 && done[a] > -1e29 && done[a] - so[a + 1] > -SLACK && sound(b, T) > 1 && !own([a, b], list[i + 1]?.[0] ?? T)
      && natural(trace(a, S - tail[a]), words.length - 1, words.length - 2));
    if (cut) { to = Math.min(T, cut[0] + 2); path = trace(to - 1, S - tail[to - 1]); }
    // Before the first word: the same search backwards, from a word that is surely in its place
    const w = Math.min(12, words.length - 1), stop = first[w], ta = path.findIndex(j => j >= stop);
    if (ta > 0 && ta < 1500) {
      let g = new Float64Array(stop + 1).fill(-1e30), h = new Float64Array(stop + 1);
      const open = new Float64Array(ta + 1).fill(-1e30), step = Array(ta);
      g[path[ta]] = 0;
      for (let t = ta - 1; t >= 0; t--) {
        const go = step[t] = new Uint8Array(stop + 1);
        for (let j = 0; j <= stop; j++) {
          let b = g[j], k = 0;
          if (j + 1 <= stop && g[j + 1] > b) { b = g[j + 1]; k = 1; }
          if (j + 2 <= stop && skip[j + 1] && g[j + 2] > b) { b = g[j + 2]; k = 2; }
          h[j] = b + E[t * Q + id[j]]; go[j] = k;
        }
        [g, h] = [h, g];
        open[t] = Math.max(g[0], g[1]);
        if (g[1] > g[0]) step[t].alone = 1;
      }
      let whole = 0;
      const rest = new Float64Array(ta + 1);
      for (let t = ta - 1; t >= 0; t--) rest[t] = whole += E[t * Q + id[path[t]]];
      const third = path.findIndex(j => j >= first[Math.min(3, w)]) - spoken(words.slice(0, 3).join(''));
      const onward = f => { const p = path.slice(); let j = step[f].alone ? 1 : 0; p.fill(0, 0, f); for (let t = f; t < ta; t++) { p[t] = j; j += step[t][j]; } return p; };
      const c = list.filter(([a, b]) => b < third && b < ta && open[b - 1] - rest[b - 1] > -SLACK && sound(0, a) > 1 && natural(onward(b - 1), 0, 1)).at(-1);
      if (c) { from = Math.max(0, c[1] - 2); path = onward(from); }
    }
  }
  const enter = new Float64Array(S).fill(-1);
  for (let t = to - 1; t >= from; t--) enter[path[t]] = t;
  const out = first.map(f => enter[f] < 0 ? -1 : enter[f] > from ? enter[f] * HOP / SR + .025 : from * HOP / SR);      // the search marks words 25 ms early on average
  for (let i = out.length - 1, x = to * HOP / SR; i >= 0; i--) { if (out[i] < 0) out[i] = x; x = out[i]; }
  return { starts: out.map(x => Math.round(x * 1000) / 1000), score, from: from * HOP / SR, to: to < T ? to * HOP / SR : pcm.length / 24000 };
}

onmessage = async ({ data: { id, pcm, words, voice } }) => {
  try {
    model ||= await (await fetch('model.json')).json();
    const x = new Float32Array(pcm.length);
    for (let i = 0; i < x.length; i++) x[i] = pcm[i] / 32768;
    postMessage({ id, ...times(x, words, voice) });
  } catch (e) { postMessage({ id, error: String(e.message || e) }); }
};

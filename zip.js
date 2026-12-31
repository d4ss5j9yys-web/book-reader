// Zip files: reading (.docx, a book from another device) and writing (notes for Word, a book for another device).
const ZIP = (() => {
  const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; });
  const crc = u => { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = TABLE[(c ^ u[i]) & 255] ^ c >>> 8; return (c ^ 0xffffffff) >>> 0; };
  // The names in the file, and each one's content when it is asked for; null when this is not a zip file.
  async function open(file) {
    const from = Math.max(0, file.size - 65557), end = new DataView(await file.slice(from).arrayBuffer());
    let e = end.byteLength - 22;
    while (e >= 0 && end.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) return null;
    const at = end.getUint32(e + 16, true), dir = new DataView(await file.slice(at, at + end.getUint32(e + 12, true)).arrayBuffer()), files = new Map;
    for (let i = 0; i + 46 <= dir.byteLength && dir.getUint32(i, true) === 0x02014b50;) {
      const n = dir.getUint16(i + 28, true);
      files.set(new TextDecoder().decode(new Uint8Array(dir.buffer, i + 46, n)), { method: dir.getUint16(i + 10, true), size: dir.getUint32(i + 20, true), at: dir.getUint32(i + 42, true) });
      i += 46 + n + dir.getUint16(i + 30, true) + dir.getUint16(i + 32, true);
    }
    const get = async name => {
      const f = files.get(name);
      if (!f) return null;
      const h = new DataView(await file.slice(f.at, f.at + 30).arrayBuffer()), s = f.at + 30 + h.getUint16(26, true) + h.getUint16(28, true), raw = file.slice(s, s + f.size);
      return new Response(f.method ? raw.stream().pipeThrough(new DecompressionStream('deflate-raw')) : raw);
    };
    return { has: n => files.has(n), text: async n => (await get(n))?.text() ?? null, bytes: async n => (await get(n))?.arrayBuffer() ?? null };
  }
  // Built part by part, so that a long book is never whole in memory.
  function maker() {
    const parts = [], dir = [];
    let at = 0, count = 0;
    const put = b => { parts.push(b); at += b.size; };
    return {
      add(name, data) {
        const u = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data), n = new TextEncoder().encode(name), h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46)), sum = crc(u);
        if (at + u.length > 4e9) throw Error('הספר גדול מדי לקובץ אחד. נסה בלי ההקלטות.');
        h.setUint32(0, 0x04034b50, true); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint32(42, at, true);
        for (const [v, o] of [[h, 4], [c, 6]]) { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 8, 0x21, true); v.setUint32(o + 10, sum, true); v.setUint32(o + 14, u.length, true); v.setUint32(o + 18, u.length, true); v.setUint16(o + 22, n.length, true); }
        put(new Blob([h, n, u])); dir.push(c, n); count++;
      },
      done(type = 'application/zip') {
        const d = new Blob(dir), e = new DataView(new ArrayBuffer(22));
        e.setUint32(0, 0x06054b50, true); e.setUint16(8, count, true); e.setUint16(10, count, true); e.setUint32(12, d.size, true); e.setUint32(16, at, true);
        return new Blob([...parts, d, e], { type });
      },
    };
  }
  return { open, maker };
})();

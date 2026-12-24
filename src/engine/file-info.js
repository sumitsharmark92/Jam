// Reads an audio file's title, artist, cover and length in the browser. Nothing is uploaded.

/** A stable id from the file's contents, so the same song added twice is recognised. */
export async function songId(file) {
  const edge = 256 * 1024;
  const parts = file.size <= edge * 2 ? [file] : [file.slice(0, edge), file.slice(file.size - edge)];
  const data = await new Blob([...parts, String(file.size)]).arrayBuffer();
  if (crypto.subtle) return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
  const h = [0x811c9dc5, 0x01000193, 0xdeadbeef, 0x41c6ce57]; // plain http during development
  new Uint8Array(data).forEach((b, i) => { h[i & 3] = Math.imul(h[i & 3] ^ b, 16777619); });
  return h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

export function lengthOf(file) {
  return new Promise(done => {
    const a = document.createElement('audio'), url = URL.createObjectURL(file);
    const end = v => { URL.revokeObjectURL(url); a.removeAttribute('src'); done(v); };
    a.preload = 'metadata';
    a.onloadedmetadata = () => {
      if (Number.isFinite(a.duration)) return end(a.duration);
      a.ondurationchange = () => Number.isFinite(a.duration) && end(a.duration); // some files need a nudge to tell
      a.currentTime = 1e7;
    };
    a.onerror = () => end(0);
    setTimeout(() => end(Number.isFinite(a.duration) ? a.duration : 0), 6000);
    a.src = url;
  });
}

const text = (bytes, enc) => new TextDecoder(['iso-8859-1', 'utf-16', 'utf-16be', 'utf-8'][enc] || 'utf-8').decode(bytes).replace(/\0+$/, '').split('\0')[0].trim();

/** Tags from MP3 (ID3v2) and M4A files. */
export async function readTags(file) {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const ascii = (a, i, n) => String.fromCharCode(...a.subarray(i, i + n));
  if (ascii(head, 0, 3) === 'ID3') return id3(file, head);
  if (ascii(head, 4, 4) === 'ftyp') return mp4(file);
  return {};
}
async function id3(file, head) {
  const major = head[3];
  const size = (head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9];
  const b = new Uint8Array(await file.slice(10, 10 + Math.min(size, 8 * 1024 * 1024)).arrayBuffer());
  const out = {};
  let i = 0;
  const idLen = major === 2 ? 3 : 4, headLen = major === 2 ? 6 : 10;
  while (i + headLen < b.length) {
    const id = String.fromCharCode(...b.subarray(i, i + idLen));
    if (!/^[A-Z0-9]+$/.test(id)) break;
    const n = major === 2 ? (b[i + 3] << 16) | (b[i + 4] << 8) | b[i + 5]
      : major === 4 ? (b[i + 4] << 21) | (b[i + 5] << 14) | (b[i + 6] << 7) | b[i + 7] : (b[i + 4] * 2 ** 24) + (b[i + 5] << 16) + (b[i + 6] << 8) + b[i + 7];
    if (n <= 0 || i + headLen + n > b.length) break;
    const d = b.subarray(i + headLen, i + headLen + n);
    if (id === 'TIT2' || id === 'TT2') out.title = text(d.subarray(1), d[0]).slice(0, 200);
    else if (id === 'TPE1' || id === 'TP1') out.artist = text(d.subarray(1), d[0]).slice(0, 100);
    else if ((id === 'APIC' || id === 'PIC') && !out.picture) {
      let p = 1;
      if (id === 'PIC') p = 4; else { while (p < d.length && d[p]) p++; p++; }
      p++; // picture type
      if (d[0] === 1 || d[0] === 2) { while (p + 1 < d.length && (d[p] || d[p + 1])) p += 2; p += 2; } else { while (p < d.length && d[p]) p++; p++; }
      out.picture = new Blob([d.slice(p)]);
    }
    i += headLen + n;
  }
  return out;
}
async function mp4(file) {
  // Find moov > udta > meta > ilst. The moov box can be at either end of the file.
  const out = {};
  const u32 = (a, i) => a[i] * 2 ** 24 + (a[i + 1] << 16) + (a[i + 2] << 8) + a[i + 3];
  let at = 0, moov = null;
  for (let guard = 0; at < file.size && guard < 60; guard++) {
    const h = new Uint8Array(await file.slice(at, at + 16).arrayBuffer());
    if (h.length < 8) break;
    const type = String.fromCharCode(...h.subarray(4, 8));
    let size = u32(h, 0);
    if (size === 1) size = u32(h, 8) * 2 ** 32 + u32(h, 12);
    if (type === 'moov') { moov = new Uint8Array(await file.slice(at + 8, at + Math.min(size, 12 * 1024 * 1024)).arrayBuffer()); break; }
    if (size < 8) break;
    at += size;
  }
  if (!moov) return out;
  const walk = (a, path) => {
    for (let i = 0; i + 8 <= a.length;) {
      const n = u32(a, i), type = String.fromCharCode(...a.subarray(i + 4, i + 8));
      if (n < 8) break;
      const body = a.subarray(i + 8, i + n);
      if (path === 'ilst' && ['\u00a9nam', '\u00a9ART', 'covr'].includes(type) && body.length > 16) {
        const v = body.subarray(16);
        if (type === 'covr') out.picture = new Blob([v.slice()]);
        else out[type === '\u00a9nam' ? 'title' : 'artist'] = text(v, 3).slice(0, 200);
      } else if (type === 'udta') walk(body, 'udta');
      else if (type === 'meta') walk(body.subarray(4), 'meta');
      else if (type === 'ilst') walk(body, 'ilst');
      i += n;
    }
  };
  walk(moov, 'moov');
  return out;
}

/** A small square cover (under 30 KB) to show friends. WebP is about a third smaller; browsers that can't write it give something else. */
export async function makeCover(blob) {
  const img = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  for (const [px, q] of [[240, 0.72], [160, 0.7], [120, 0.6]]) {
    c.width = c.height = px;
    const s = Math.min(img.width, img.height);
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, px, px);
    const webp = c.toDataURL('image/webp', q), url = webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', q);
    if (url.length < 28000) return url;
  }
  return '';
}

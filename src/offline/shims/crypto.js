// The few pieces of node:crypto the room server uses, for running it inside a browser (a jam without internet).
const K = new Uint32Array(64), H0 = new Uint32Array(8);
{ // the constants of SHA-256: fractional parts of roots of the first primes
  let n = 0;
  for (let p = 2; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (n < 8) H0[n] = (Math.sqrt(p) % 1) * 2 ** 32;
    K[n++] = (Math.cbrt(p) % 1) * 2 ** 32;
  }
}
const bytes = x => (typeof x === 'string' ? new TextEncoder().encode(x) : new Uint8Array(x));
export function sha256(input) {
  const m = bytes(input), size = ((m.length + 72) >> 6) << 6, b = new Uint8Array(size), v = new DataView(b.buffer), h = H0.slice(), w = new Uint32Array(64);
  b.set(m); b[m.length] = 0x80;
  v.setUint32(size - 8, Math.floor(m.length / 2 ** 29)); v.setUint32(size - 4, (m.length << 3) >>> 0);
  const r = (x, n) => (x >>> n) | (x << (32 - n));
  for (let at = 0; at < size; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getUint32(at + i * 4);
    for (let i = 16; i < 64; i++) w[i] = w[i - 16] + (r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10));
    let [a, c, d, e, f, g, i2, j] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (j + (r(f, 6) ^ r(f, 11) ^ r(f, 25)) + ((f & g) ^ (~f & i2)) + K[i] + w[i]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & c) ^ (a & d) ^ (c & d))) | 0;
      j = i2; i2 = g; g = f; f = (e + t1) | 0; e = d; d = c; c = a; a = (t1 + t2) | 0;
    }
    [a, c, d, e, f, g, i2, j].forEach((x, i) => { h[i] += x; });
  }
  const out = new Uint8Array(32), o = new DataView(out.buffer);
  h.forEach((x, i) => o.setUint32(i * 4, x));
  return out;
}
const join = parts => { const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return all; };
export const encode = (b, how) => {
  if (how === 'latin1') return String.fromCharCode(...b);
  if (how === 'hex') return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  const s = btoa(String.fromCharCode(...b));
  return how === 'base64url' ? s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : s;
};
const collect = finish => { const parts = []; const o = { update(x) { parts.push(bytes(x)); return o; }, digest: how => encode(finish(join(parts)), how) }; return o; };
export const createHash = () => collect(sha256);
export function createHmac(_name, key) {
  let k = bytes(key);
  if (k.length > 64) k = sha256(k);
  const pad = v => { const p = new Uint8Array(64).fill(v); k.forEach((x, i) => { p[i] ^= x; }); return p; };
  return collect(m => sha256(join([pad(0x5c), sha256(join([pad(0x36), m]))])));
}
export const randomBytes = n => { const b = globalThis.crypto.getRandomValues(new Uint8Array(n)); return { toString: how => encode(b, how) }; };
export const randomInt = max => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % max;
export const randomUUID = () => encode(globalThis.crypto.getRandomValues(new Uint8Array(16)), 'hex');
export const timingSafeEqual = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };
export default { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual };

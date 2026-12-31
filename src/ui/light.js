// What a picture does to a dark room: the light it throws (seen small, blurred, and a little stronger than it is), and its one
// strongest colour. Used by the app and by the homepage, so nothing else is needed here.

/** The light of a picture, n by n, and its average. `img` is anything a canvas can draw and read. */
export function lightOf(img, n = 24) {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, n, n);
  let d = Float32Array.from(x.getImageData(0, 0, n, n).data, v => v / 255);
  for (let pass = 0; pass < 2; pass++) for (const step of [1, n]) {
    const e = new Float32Array(d.length), R = 4;
    for (let i = 0; i < n * n; i++) {
      const at = step === 1 ? i % n : (i / n) | 0;
      for (let k = 0; k < 3; k++) { let s = 0, m = 0; for (let j = -R; j <= R; j++) { const q = at + j; if (q < 0 || q >= n) continue; s += d[(i + j * step) * 4 + k]; m++; } e[i * 4 + k] = s / m; }
    }
    d = e;
  }
  const out = new Uint8Array(n * n * 4), avg = [0, 0, 0];
  for (let i = 0; i < n * n; i++) {
    const s = strong(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    for (let k = 0; k < 3; k++) { out[i * 4 + k] = Math.min(255, s[k] * 215); avg[k] += (s[k] / n / n) * 0.843; }
    out[i * 4 + 3] = 255;
  }
  return { map: out, n, avg };
}
function strong(r, g, b) {
  const m = Math.max(r, g, b) + 1e-3, l = (0.3 * r + 0.59 * g + 0.11 * b) / m, s = 1 - Math.min(r, g, b) / m, k = 2.05 - 0.95 * s;
  return [r, g, b].map(v => Math.max(0, l + (v / m - l) * k) ** 1.08 * m ** 0.26);
}
/** The two lights a picture throws, left and right, as CSS colours. */
export function lamps({ map, n }) {
  const side = (from, to) => {
    const t = [0, 0, 0]; let w = 0;
    for (let y = 0; y < n; y++) for (let x = from; x < to; x++) { const i = (y * n + x) * 4, m = Math.max(map[i], map[i + 1], map[i + 2]), v = (m - Math.min(map[i], map[i + 1], map[i + 2])) / 255 + 0.04; for (let k = 0; k < 3; k++) t[k] += map[i + k] * v; w += v; }
    const c = t.map(v => v / w), top = Math.max(...c, 1), up = Math.min(255 / top, Math.max(1, 225 / top)); // lamps are bright, whatever the picture
    return `rgb(${c.map(v => Math.round(v * up)).join(' ')})`;
  };
  return [side(0, n >> 1), side(n >> 1, n)];
}
/** OKLCH to a colour every screen can show. */
export function fromHue(l, c, h) {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963 * a + 0.2158 * b) ** 3, M = (l - 0.1056 * a - 0.0639 * b) ** 3, S = (l - 0.0895 * a - 1.2914 * b) ** 3;
  const gamma = v => { const x = Math.max(0, Math.min(1, v)); return Math.round(255 * (x <= 0.0031 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)); };
  return `rgb(${gamma(4.0767 * L - 3.3077 * M + 0.231 * S)} ${gamma(-1.2684 * L + 2.6097 * M - 0.3413 * S)} ${gamma(-0.0042 * L - 0.7034 * M + 1.7076 * S)})`;
}
/** The most present strong colour, as OKLCH hue and chroma. Null for black-and-white covers. */
export function strongest(img) {
  const n = 28, cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const x = cv.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, n, n);
  const d = x.getImageData(0, 0, n, n).data;
  const bins = Array.from({ length: 24 }, () => ({ w: 0, a: 0, b: 0 }));
  const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  for (let i = 0; i < d.length; i += 4) {
    const r = lin(d[i]), g = lin(d[i + 1]), b = lin(d[i + 2]);
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
    const L = 0.2105 * l + 0.7936 * m - 0.0041 * s, A = 1.978 * l - 2.4286 * m + 0.4506 * s, B = 0.0259 * l + 0.7828 * m - 0.8087 * s;
    const C = Math.hypot(A, B);
    if (L < 0.18 || L > 0.96 || C < 0.03) continue;
    const bin = bins[Math.floor((((Math.atan2(B, A) * 180) / Math.PI + 360) % 360) / 15)];
    const w = C * C * (L > 0.35 ? 1.5 : 1);
    bin.w += w; bin.a += A * w; bin.b += B * w;
  }
  const best = bins.reduce((x1, y) => (y.w > x1.w ? y : x1));
  if (best.w < 0.02) return null;
  const a = best.a / best.w, b = best.b / best.w;
  return [((Math.atan2(b, a) * 180) / Math.PI + 360) % 360, Math.min(0.16, Math.max(0.06, Math.hypot(a, b) * 0.95))];
}

// The maths behind lining phones up by ear: a short rising chirp, and finding it in a recording.
// A chirp sweeps through many pitches, so it can be placed to a fraction of a millisecond even in a noisy room.
// Pure functions, tested in tests/unit/chirp.test.mjs.
export const CHIRP = { seconds: 0.06, from: 2000, to: 6000, lead: 0.05 }; // lead: silence before it in public/chirp.mp3
const RATE = 16000; // recordings are brought down to this: plenty for 2 to 6 kHz, and quick on a phone

export function makeChirp(rate) {
  const { seconds, from, to } = CHIRP, n = Math.round(seconds * rate), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    out[i] = 0.9 * Math.sin(2 * Math.PI * (from * t + ((to - from) * t * t) / (2 * seconds))) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  return out;
}
/** A lower sample rate, averaging what falls in between. */
export function resample(x, from, to = RATE) {
  if (from === to) return x;
  const step = from / to, n = Math.floor(x.length / step), out = new Float32Array(n), half = Math.max(0.5, step / 2);
  for (let i = 0; i < n; i++) {
    const mid = i * step, a = Math.max(0, Math.ceil(mid - half)), b = Math.min(x.length - 1, Math.floor(mid + half));
    let sum = 0;
    for (let j = a; j <= b; j++) sum += x[j];
    out[i] = sum / Math.max(1, b - a + 1);
  }
  return out;
}
/**
 * Looks for one chirp around each expected time. All times in seconds from the start of the recording.
 * Returns [{ at, score } or null]; score is how well it matches, 0 to 1. Echoes come later than the
 * direct sound and can be louder, so the first clear match wins, not the strongest.
 */
export function findChirps(recording, rate, expected, { reach = 0.3, clear = 0.16 } = {}) {
  const x = resample(recording, rate), ref = resample(makeChirp(rate), rate), n = ref.length;
  let energy = 0;
  for (const v of ref) energy += v * v;
  const sums = new Float64Array(x.length + 1); // running energy of the recording
  for (let i = 0; i < x.length; i++) sums[i + 1] = sums[i] + x[i] * x[i];
  return expected.map(t => {
    const a = Math.max(0, Math.round((t - reach) * RATE)), b = Math.min(x.length - n - 1, Math.round((t + reach) * RATE));
    if (b - a < 10) return null;
    const c = new Float32Array(b - a);
    let best = 0, top = 0;
    for (let k = a; k < b; k++) {
      let s = 0;
      for (let j = 0; j < n; j++) s += x[k + j] * ref[j];
      const v = Math.abs(s);
      c[k - a] = v;
      if (v > top) { top = v; best = k - a; }
    }
    const from = Math.max(0, best - Math.round(0.03 * RATE));
    let first = best;
    for (let i = from + 1; i < best; i++) if (c[i] > top * 0.55 && c[i] >= c[i - 1] && c[i] >= c[i + 1]) { first = i; break; }
    // The first match can start with a small side peak: climb to the top of that hill.
    for (let i = first; i < Math.min(c.length, first + Math.round(0.0006 * RATE)); i++) if (c[i] > c[first]) first = i;
    const l = c[first - 1] || 0, m = c[first], r = c[first + 1] || 0, bend = l - 2 * m + r; // between two samples
    const score = m / (Math.sqrt((sums[a + first + n] - sums[a + first]) * energy) || 1);
    return score < clear ? null : { at: (a + first + (bend ? (0.5 * (l - r)) / bend : 0)) / RATE, score };
  });
}
/**
 * From the chirps that were heard to what each phone must change.
 * heard: [{ id, off }] with off = how much later than planned it sounded, in ms (one entry per chirp).
 * Returns { trims: { id: ms }, apart, missing }. A phone whose own two chirps disagree isn't trusted.
 */
export function trimsFrom(heard, ids, { agree = 6 } = {}) {
  const offs = new Map();
  for (const id of ids) {
    const mine = heard.filter(h => h.id === id).map(h => h.off);
    if (!mine.length) continue;
    const mean = mine.reduce((a, b) => a + b, 0) / mine.length;
    if (Math.max(...mine) - Math.min(...mine) <= agree) offs.set(id, mean);
  }
  const all = [...offs.values()].sort((a, b) => a - b), mid = all.length ? (all[(all.length - 1) >> 1] + all[all.length >> 1]) / 2 : 0;
  return { trims: Object.fromEntries([...offs].map(([id, off]) => [id, off - mid])), apart: all.length ? all.at(-1) - all[0] : 0, missing: ids.filter(id => !offs.has(id)) };
}

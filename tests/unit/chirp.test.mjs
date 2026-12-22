import test from 'node:test';
import assert from 'node:assert/strict';
import { CHIRP, findChirps, makeChirp, trimsFrom } from '../../src/engine/chirp.js';

/** A pretend room: chirps at known times, each with its own loudness and echoes, under noise and a humming fridge. */
function roomOf(rate, seconds, chirps, { noise = 0.02, seed = 7 } = {}) {
  const x = new Float32Array(Math.round(rate * seconds)), c = makeChirp(rate);
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 2147483648 - 1; };
  const put = (t, gain) => {
    const at = t * rate, i0 = Math.floor(at), f = at - i0;
    for (let i = 0; i < c.length; i++) if (i0 + i + 1 < x.length) { x[i0 + i] += c[i] * gain * (1 - f); x[i0 + i + 1] += c[i] * gain * f; }
  };
  for (const { at, gain = 0.2, echoes = [] } of chirps) { put(at, gain); for (const [later, g] of echoes) put(at + later, gain * g); }
  for (let i = 0; i < x.length; i++) x[i] += rnd() * noise + 0.05 * Math.sin((2 * Math.PI * 50 * i) / rate);
  return x;
}
for (const rate of [48000, 44100]) test(`chirps are found to a fraction of a millisecond at ${rate} Hz, through noise and echoes`, () => {
  const truth = [0.512, 1.161, 1.803, 2.4405, 3.1009];
  const rec = roomOf(rate, 4, [
    { at: truth[0] }, { at: truth[1], gain: 0.06 }, // a quiet phone in the corner
    { at: truth[2], echoes: [[0.004, 0.5], [0.011, 0.8]] }, { at: truth[3], echoes: [[0.007, 1.3]] }, // the wall is louder than the phone
    { at: truth[4], gain: 0.5 },
  ]);
  const found = findChirps(rec, rate, [0.5, 1.14, 1.78, 2.42, 3.06]);
  truth.forEach((t, i) => assert.ok(found[i] && Math.abs(found[i].at - t) < 0.0006, `chirp ${i}: ${found[i]?.at} instead of ${t}`));
});
test('silence, noise and music aren’t mistaken for a chirp', () => {
  const rate = 48000;
  assert.deepEqual(findChirps(roomOf(rate, 2, []), rate, [0.5, 1.2]), [null, null]);
  const loud = roomOf(rate, 2, [], { noise: 0.5 });
  assert.deepEqual(findChirps(loud, rate, [0.5, 1.2]), [null, null]);
  const tune = Float32Array.from({ length: rate * 2 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 2500 * i) / rate) + 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate));
  assert.deepEqual(findChirps(tune, rate, [0.5, 1.2]), [null, null]);
});
test('what each phone has to change: late phones play earlier, and a phone that contradicts itself is left alone', () => {
  const { trims, apart, missing } = trimsFrom([{ id: 'a', off: 40 }, { id: 'b', off: 100 }, { id: 'c', off: 44 }, { id: 'a', off: 41 }, { id: 'b', off: 101 }, { id: 'c', off: 43 }, { id: 'd', off: 10 }, { id: 'd', off: 90 }], ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(trims, { a: -3, b: 57, c: 0 });
  assert.equal(apart, 60);
  assert.deepEqual(missing, ['d', 'e']);
  assert.deepEqual(trimsFrom([], ['a']), { trims: {}, apart: 0, missing: ['a'] });
});
test('the chirp itself is short, soft at its ends and within the range phone speakers play well', () => {
  const c = makeChirp(48000);
  assert.equal(c.length, Math.round(CHIRP.seconds * 48000));
  assert.ok(Math.abs(c[0]) < 0.001 && Math.abs(c.at(-1)) < 0.001 && Math.max(...c) <= 0.9);
});

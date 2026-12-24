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
/** What was heard: for each round, how late every phone was (null: not heard). */
const rounds = (ids, ...all) => all.flatMap((offs, round) => offs.flatMap((off, i) => (off === null ? [] : [{ id: ids[i], round, off }])));
test('what each phone has to change: late phones play earlier, and a phone that contradicts itself is left alone', () => {
  const { trims, apart, missing } = trimsFrom(rounds('abcde', [40, 100, 44, 10], [41, 101, 43, 90]), [...'abcde']);
  assert.deepEqual(Object.fromEntries(Object.entries(trims).map(([id, ms]) => [id, Math.round(ms * 10) / 10])), { a: -3, b: 57, c: 0 }); // (the server passes on tenths)
  assert.equal(Math.round(apart), 60);
  assert.deepEqual(missing, ['d', 'e']);
  assert.deepEqual(trimsFrom([], ['a']), { trims: {}, apart: 0, missing: ['a'] });
});
test('a recording that slips a little halfway doesn’t matter: what counts is how the phones relate to each other', () => {
  const between = trimsFrom(rounds('abc', [34, 94, 9], [44, 104, 19]), [...'abc']);
  assert.deepEqual(between, { trims: { a: 0, b: 60, c: -25 }, apart: 85, missing: [] });
  assert.deepEqual(trimsFrom(rounds('ab', [5, 25], [-15, 5]), [...'ab']), { trims: { a: -10, b: 10 }, apart: 20, missing: [] }, 'two phones, and the other way');
  assert.deepEqual(trimsFrom(rounds('abcd', [34, 94, 9, null], [44, 104, 19, 44]), [...'abcd']).trims, { a: 0, b: 60, c: -25, d: 0 }, 'also for one that was heard only after it');
  assert.deepEqual(trimsFrom(rounds('abc', [34, 94, 9], [34, 104, 19]), [...'abc']), between, 'in the middle of the second round');
  assert.deepEqual(trimsFrom(rounds('abc', [34, 94, 19], [44, 104, 19]), [...'abc']), between, 'in the middle of the first');
  // When only one phone changed, it could just as well be that phone. Better no answer than a wrong one.
  assert.deepEqual(trimsFrom(rounds('abc', [34, 94, 9], [34, 94, 19]), [...'abc']), { trims: { a: -30, b: 30 }, apart: 60, missing: ['c'] });
  assert.deepEqual(trimsFrom(rounds('ab', [0, 20], [0, 30]), [...'ab']).missing, ['b']);
});
test('the chirp itself is short, soft at its ends and within the range phone speakers play well', () => {
  const c = makeChirp(48000);
  assert.equal(c.length, Math.round(CHIRP.seconds * 48000));
  assert.ok(Math.abs(c[0]) < 0.001 && Math.abs(c.at(-1)) < 0.001 && Math.max(...c) <= 0.9);
});

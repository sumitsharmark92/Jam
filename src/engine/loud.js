// Loud mode's player: several phones in one room, close enough together to be one speaker.
// The ordinary player is good to about 20 ms: perfect across town, an echo across a table. This one decodes the
// whole song and puts every sample on the sound card's own clock.
//   - getOutputTimestamp() says when a sample really leaves this device
//   - small gaps close by playing up to 0.4% faster or slower, which nobody hears
//   - what no clock can know (a slow amplifier, a Bluetooth speaker) is measured by ear, see hearChirps()
// It needs the screen on. With the phone locked, the engine goes back to the ordinary player.
import { serverNow, syncClock } from '../core/clock.js';
import { emit } from '../core/bus.js';
import { store } from '../utils/storage.js';
import { isPhone } from '../utils/links.js';
import { openMicrophone } from '../utils/microphone.js';
import { keyOf } from '../utils/media.js';
import { bytesOf } from './prefetch.js';
import { getFile } from './files.js';
import { CHIRP, findChirps, makeChirp } from './chirp.js';

const MAX_SECONDS = 15 * 60;   // longer recordings would fill a phone's memory
const FADE = 0.012;
export const loud = { on: false, effect: 'together', place: 0, count: 1, quiet: false, trim: Number(store.get('jam:loudtrim')) || 0 };
export const loudPossible = () => !!(window.AudioContext && window.OfflineAudioContext);

// ---------- the chain: song, side, effect, loudness, volume ----------
let ctx = null, split, left, right, effect, duck, squeeze, volume, chirp = null;
function build(context = new AudioContext({ latencyHint: 'playback' })) {
  ctx = context;
  split = ctx.createChannelSplitter(2);
  left = ctx.createGain(); right = ctx.createGain(); effect = ctx.createGain(); duck = ctx.createGain(); volume = ctx.createGain();
  squeeze = ctx.createDynamicsCompressor(); // small speakers sound louder when quiet parts come up a little
  squeeze.threshold.value = -20; squeeze.ratio.value = 3; squeeze.attack.value = 0.005; squeeze.release.value = 0.2;
  split.connect(left, 0); split.connect(right, 1);
  left.connect(effect); right.connect(effect);
  effect.connect(duck).connect(squeeze).connect(volume).connect(ctx.destination);
}
/** Call inside a tap. */
export async function startLoud() {
  if (!ctx) build();
  if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 1500))]).catch(() => {});
  if (!chirp) {
    // An MP3, like the songs: whatever a browser's MP3 reader adds at the start, it adds to both, and the tuning takes it out.
    chirp = await fetch('/chirp.mp3').then(r => r.arrayBuffer()).then(b => ctx.decodeAudioData(b)).catch(() => {
      const c = makeChirp(ctx.sampleRate), b = ctx.createBuffer(1, c.length + Math.round(CHIRP.lead * ctx.sampleRate), ctx.sampleRate);
      b.copyToChannel(c, 0, Math.round(CHIRP.lead * ctx.sampleRate));
      return b;
    });
  }
  loud.on = ctx.state === 'running';
  if (loud.on) syncClock(6);
  return loud.on;
}
/**
 * The sound moved to another device: earbuds, a cable. The old chain may carry on where nobody hears it, and even say
 * that it's running. So a new one is built there, and the old one ends once the new one runs.
 */
let renewing = false, renewedAt = -1e9;
export async function renewLoud() {
  if (!ctx || renewing) return;
  renewing = true;
  const old = ctx, level = volume.gain.value, hushed = duck.gain.value, next = new AudioContext({ latencyHint: 'playback' });
  await Promise.race([next.resume(), new Promise(r => setTimeout(r, 1500))]).catch(() => {});
  // Get to know its clock first, so the song starts there on the right sample.
  const known = [];
  for (let i = 0; i < 22 && next.state === 'running'; i++) { await new Promise(r => setTimeout(r, 50)); if (i > 7) known.push(clocksOf(next)); }
  if (next.state === 'running' && ctx === old) {
    silence(); now = null;
    build(next);
    volume.gain.value = level; duck.gain.value = hushed;
    heardAt.splice(0, Infinity, ...known.map(k => k.heard)); madeAt.splice(0, Infinity, ...known.map(k => k.made));
    setTimeout(() => old.close().catch(() => {}), 200);
    emit('loud:moved');
  } else next.close().catch(() => {});
  moved = 0; renewing = false; renewedAt = performance.now();
}
navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (loud.on) renewLoud(); });
export function stopLoud() { loud.on = false; loud.quiet = false; loudDeck.stop(); songs.clear(); ctx?.suspend().catch(() => {}); }
setInterval(() => { if (loud.on && !document.hidden) syncClock(5); }, 4000);

// ---------- three clocks: the server's, this page's and the sound card's ----------
const page = [], heardAt = [], madeAt = [];
const keep = (list, v) => { list.push(v); if (list.length > 32) list.shift(); };
const middle = list => { const s = [...list].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };
function clocksOf(context) {
  const p = performance.now(), c = context.currentTime * 1000, s = context.getOutputTimestamp?.();
  const told = s?.performanceTime > 0 && s.contextTime > 0 && Math.abs(s.performanceTime - p) < 1000 && Math.abs(s.contextTime * 1000 - c) < 1000; // some browsers answer with zeros or nonsense
  return { page: serverNow() - p, made: c - p, heard: told ? s.contextTime * 1000 - s.performanceTime : c - p - (context.outputLatency || context.baseLatency || 0) * 1000 };
}
function readClocks() {
  const { page: at, made, heard } = clocksOf(ctx);
  keep(page, at);
  keep(madeAt, made);
  // Every way out has its own delay. When it jumps and stays there, or the clock stands still, the sound has moved.
  moved = heardAt.length > 8 && Math.abs(heard - middle(heardAt)) > 45 ? moved + 1 : 0;
  if (moved > 3 && performance.now() - renewedAt > 15000) renewLoud();
  keep(heardAt, heard);
}
let moved = 0;
/** The sound-clock second at which something must be placed to be heard at this server time. */
const soundTime = server => (server - loud.trim - middle(page) + middle(heardAt)) / 1000;
/** The server time at which what's placed at this sound-clock second is heard (as far as the room is concerned). */
const serverTime = c => c * 1000 - middle(heardAt) + middle(page) + loud.trim;

// ---------- songs, decoded ----------
const songs = new Map(); // key -> { state: loading | ready | failed, buffer }
const fits = m => m?.type === 'audio' && !m.live && !m.hidden && !(m.duration > MAX_SECONDS);
/** Ready to play it here. While a call has the sound card, the ordinary player steps in. */
export const loudReady = m => ctx?.state === 'running' && fits(m) && songs.get(keyOf(m))?.state === 'ready';
/** Decodes the song that's on, then the next. Everything else is forgotten: a decoded song is big. */
export function prepareLoud(items, done) {
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  const want = items.filter(fits), keys = new Set(want.map(keyOf));
  for (const k of songs.keys()) if (!keys.has(k)) songs.delete(k);
  for (const m of want) {
    const key = keyOf(m), had = songs.get(key);
    if (had?.state === 'loading') return;
    if (had) continue;
    if (m.src === 'file' && !getFile(m.ref)) return; // a friend's file that's still on its way
    const song = { state: 'loading', buffer: null };
    songs.set(key, song);
    const rate = isPhone && m.duration > 90 ? 32000 : ctx.sampleRate; // phone speakers end before 16 kHz anyway
    bytesOf(m).then(b => new OfflineAudioContext(2, 1, rate).decodeAudioData(b))
      .then(buffer => { song.buffer = buffer; song.state = 'ready'; done(); }).catch(() => { song.state = 'failed'; setTimeout(() => { if (songs.get(key) === song) songs.delete(key); }, 8000); }); // the ordinary player carries on; another try later
    return; // one at a time
  }
}

// ---------- the deck ----------
let now = null, error = 0;
const placeOf = c => now.from.pos + (c - now.from.c) * now.from.rate;
function begin(item, buffer, play, soon) {
  const c = Math.max(soon, soundTime(play.at)), pos = Math.max(0, play.position + (serverTime(c) - play.at) / 1000);
  const old = now;
  if (old?.source) {
    const g = old.gain.gain, tail = old.item.id === item.id ? FADE : 0.3; // one song runs out under the next
    g.cancelScheduledValues(c); g.setValueAtTime(1, c); g.linearRampToValueAtTime(0, c + tail);
    old.source.stop(c + tail + 0.02);
  }
  now = { item, source: null, gain: null, from: { c, pos, rate: 1 } };
  const source = ctx.createBufferSource(), gain = ctx.createGain();
  source.buffer = buffer;
  source.connect(gain).connect(split);
  gain.gain.setValueAtTime(pos < 0.02 ? 1 : 0, c);
  if (pos >= 0.02) gain.gain.linearRampToValueAtTime(1, c + FADE);
  source.onended = () => { source.disconnect(); gain.disconnect(); };
  source.start(c, pos);
  Object.assign(now, { source, gain, stereo: buffer.numberOfChannels > 1 });
  error = 0;
}
function silence() {
  if (now?.source) { const t = ctx.currentTime, g = now.gain.gain; g.cancelScheduledValues(t); g.setValueAtTime(1, t); g.linearRampToValueAtTime(0, t + FADE); now.source.stop(t + 0.05); }
  if (now) now.source = null;
  error = 0;
}
/** How loud a phone is in the circle, 0 to 1: the sound walks from phone to phone, each handing over to the next. */
export function circleLevel(server, place = loud.place, count = loud.count) {
  if (count < 2) return 1;
  const round = Math.max(4000, count * 1300), gone = (((server / round) % 1) * count - place + count) % count, far = Math.min(gone, count - gone);
  return far < 1 ? Math.cos((far * Math.PI) / 2) ** 2 : 0;
}
export const loudLevel = () => (loud.effect === 'circle' ? circleLevel(serverNow()) : 1);
function shape() {
  const t = ctx.currentTime, sides = loud.effect === 'sides' && loud.count > 1 && now?.stereo;
  const mono = !now?.stereo;
  left.gain.setTargetAtTime(mono ? 1 : sides ? (loud.place % 2 ? 0 : 1) : 0.62, t, 0.05);
  right.gain.setTargetAtTime(mono ? 0 : sides ? (loud.place % 2 ? 1 : 0) : 0.62, t, 0.05);
  const g = effect.gain;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
  for (let i = 1; i <= 6; i++) { const c = t + i * 0.1; g.linearRampToValueAtTime(loud.effect === 'circle' ? 0.1 + 0.9 * circleLevel(serverTime(c) - loud.trim) : 1, c); }
}

export const loudDeck = {
  kind: 'loud', fine: true,
  get item() { return now?.item || null; },
  /** Called a few times a second: starts the song on the right sample, then holds it there. */
  steer(item, play) {
    readClocks();
    const buffer = songs.get(keyOf(item))?.buffer;
    if (!buffer) return;
    if (!play.playing) { silence(); now = { item, source: null, from: { c: 0, pos: play.position, rate: 0 } }; return; }
    shape();
    const soon = ctx.currentTime + 0.04;
    if (now?.item.id !== item.id || !now.source) { if (play.position + (serverTime(soon) - play.at) / 1000 < buffer.duration - 0.06) begin(item, buffer, play, soon); return; }
    const c = Math.max(soon, now.from.c);
    error = placeOf(c) - (play.position + (serverTime(c) - play.at) / 1000);
    if (Math.abs(error) > 0.05) return begin(item, buffer, play, soon);
    if (c > now.from.c) {
      const rate = Math.abs(error) < 0.0004 ? 1 : 1 - Math.max(-0.004, Math.min(0.004, error / 3));
      now.from = { c, pos: placeOf(c), rate };
      now.source.playbackRate.setValueAtTime(rate, c);
    }
  },
  error: () => error,
  play() {}, seek() {}, rate() {},
  pause() { silence(); },
  /** The part of the song that's leaving the speaker right now (currentTime moves in jumps, so it's read off the page's clock). */
  time() { return now?.source ? Math.max(0, placeOf((performance.now() + middle(heardAt)) / 1000)) : now?.from.pos || 0; },
  duration() { return 0; },
  playing() { return !!now?.source; },
  waiting() { return false; },
  volume(v) { volume?.gain.setTargetAtTime(v, ctx.currentTime, 0.02); },
  mute(m) { duck?.gain.setTargetAtTime(m || loud.quiet ? 0 : 1, ctx.currentTime, 0.04); },
  stop() { if (ctx) silence(); now = null; },
};

// ---------- lining up by ear ----------
/** Chirps so that it's heard at this server time, exactly the way the music would be. */
export function chirpAt(server) {
  readClocks();
  const s = ctx.createBufferSource();
  s.buffer = chirp;
  s.connect(squeeze); // the same way out as the music, so it's as late as the music
  s.start(Math.max(ctx.currentTime, soundTime(server) - CHIRP.lead));
}
/** Asks for the microphone, raw: anything a phone does to make voices nicer would ruin the chirps. */
export const openEar = async () => (await openMicrophone({ raw: true })).stream;
/** Records until the last chirp and says how late each was: [{ id, round, off (ms), score }]. The recording is thrown away. */
export async function hearChirps(stream, { at, slot, passes, order }) {
  await ctx.audioWorklet.addModule('/ear.js');
  const mic = ctx.createMediaStreamSource(stream), ear = new AudioWorkletNode(ctx, 'ear'), parts = [];
  ear.port.onmessage = ({ data }) => parts.push(data);
  const mute = ctx.createGain();
  mute.gain.value = 0;
  mic.connect(ear).connect(mute).connect(ctx.destination); // connected, so every browser keeps it running
  const turns = Array.from({ length: passes * order.length }, (_, i) => ({ id: order[i % order.length], round: Math.floor(i / order.length), at: at + i * slot }));
  await new Promise(r => setTimeout(r, turns.at(-1).at + slot - serverNow()));
  mic.disconnect(); ear.disconnect(); mute.disconnect();
  stream.getTracks().forEach(t => t.stop());
  if (!parts.length) return [];
  readClocks();
  const rate = ctx.sampleRate, t0 = parts[0].from, last = parts.at(-1), all = new Float32Array(Math.round((last.from - t0) * rate) + last.sound.length);
  for (const p of parts) all.set(p.sound, Math.max(0, Math.min(all.length - p.sound.length, Math.round((p.from - t0) * rate))));
  const expected = turns.map(t => (t.at - middle(page) + middle(madeAt)) / 1000 - t0);
  return findChirps(all, rate, expected).map((f, i) => f && { id: turns[i].id, round: turns[i].round, off: (f.at - expected[i]) * 1000, score: f.score }).filter(Boolean);
}
/** This phone turned out to be late (+) or early (-) by this much. */
export function adjustTrim(ms) {
  loud.trim = Math.max(-600, Math.min(600, loud.trim + ms));
  store.set('jam:loudtrim', String(Math.round(loud.trim * 10) / 10));
}

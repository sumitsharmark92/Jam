// The sound of OneMeet: one <audio> element for the whole visit.
// Phones let a page keep playing with the screen locked only through an audio element that was started
// by a tap, so the same element is used for every song and is never replaced.
import { sourceFor } from './prefetch.js';

const el = document.createElement('audio');
el.id = 'jamAudio';
el.preload = 'auto';
el.setAttribute('playsinline', '');
document.body.append(el);
export { el as audioElement };

/** A soft hush far below hearing. It keeps the page awake on a locked phone during a short pause. */
function hush(seconds) {
  const rate = 8000, n = Math.round(rate * seconds), b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(20 * Math.sin((2 * Math.PI * 30 * i) / rate)), true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}
let shortHush = null, longHush = null;

const handlers = { pause: () => {}, play: () => {}, error: () => {}, duration: () => {}, blocked: () => {}, progress: () => {} };
export const onAudio = (name, fn) => { handlers[name] = fn; };

let want = false;       // should the element be playing?
let mode = 'idle';      // idle, song or hush
let item = null, urls = [], startAt = 0;
let unlocked = false;

async function start() {
  want = true;
  try { await el.play(); unlocked = true; return true; } catch (e) {
    if (e.name === 'NotAllowedError') { want = false; handlers.blocked(); }
    return false;
  }
}
function setSource(url, at) {
  startAt = at;
  el.loop = false;
  el.src = url;
  el.playbackRate = 1;
  // Works before the file is loaded in most browsers; the metadata handler covers the rest.
  if (at > 0.05 && !item?.live) try { el.currentTime = at; } catch { /* set again below */ }
}

export const audioDeck = {
  kind: 'audio', fine: true,
  get item() { return mode === 'song' ? item : null; },
  /** Loads a song at a position. Plays right away when `play` is true. */
  load(next, at = 0, play = false) {
    item = next;
    mode = 'song';
    want = false;
    const src = sourceFor(next);
    if (!src) return false; // a friend's file that hasn't arrived yet
    urls = [src, next.url, ...(next.alt || [])].filter((u, i, a) => u && a.indexOf(u) === i).slice(1);
    setSource(src, at);
    if (play) start(); else el.load();
    return true;
  },
  /** The same sound goes on under another name: it began before its room was there. */
  adopt(next) { item = next; },
  play() { return start(); },
  pause() { want = false; el.pause(); },
  seek(t) { if (item?.live) return; startAt = t; try { el.currentTime = t; } catch { /* not seekable yet */ } },
  time() { return el.currentTime || 0; },
  duration() { return Number.isFinite(el.duration) ? el.duration : 0; },
  playing() { return !el.paused && !el.ended; },
  waiting() { return !el.paused && el.readyState < 3; },
  loaded() { return el.readyState >= 2; },
  /** Is the sound from here on already on this device? */
  has(t) { const b = el.buffered; for (let i = 0; i < b.length; i++) if (b.start(i) <= t && b.end(i) >= Math.min(t + 0.5, this.duration() || Infinity)) return true; return false; },
  bufferedTo() { const b = el.buffered; for (let i = 0; i < b.length; i++) if (b.start(i) <= el.currentTime + 0.2 && b.end(i) >= el.currentTime) return b.end(i); return 0; },
  rate(r) { if (Math.abs(el.playbackRate - r) > 0.0005) el.playbackRate = r; },
  volume(v) { el.volume = v; },
  mute(m) { el.muted = m; },
  /** Same song, from scratch: for a stream that froze, or when the phone sends new sounds somewhere else than old ones. */
  reload(at, play = true) { if (mode !== 'song' || !el.getAttribute('src')) return; setSource(el.src, at); if (play) return start(); want = false; el.load(); },
  stop() { want = false; mode = 'idle'; item = null; el.pause(); el.removeAttribute('src'); el.load(); },
};

/** Call inside a tap: lets this page start sound later by itself, including with the screen locked. */
export function unlockAudio() {
  if (unlocked || mode === 'song') return;
  shortHush = shortHush || hush(0.25);
  mode = 'idle';
  el.src = shortHush;
  start();
}
/** Keep the page awake while there's nothing to hear (host paused, or a YouTube video is on). */
export function keepAwake(on) {
  if (on && mode !== 'hush') {
    longHush = longHush || hush(8);
    mode = 'hush'; item = null;
    el.src = longHush; el.loop = true; el.playbackRate = 1; el.muted = false;
    start();
  } else if (!on && mode === 'hush') { mode = 'idle'; want = false; el.pause(); el.loop = false; }
}
export const keepingAwake = () => mode === 'hush';

el.addEventListener('loadedmetadata', () => {
  if (mode !== 'song') return;
  if (!item.live && startAt > 0.05 && Math.abs(el.currentTime - startAt) > 0.5) try { el.currentTime = startAt; } catch { /* not seekable */ }
});
el.addEventListener('durationchange', () => { if (mode === 'song' && Number.isFinite(el.duration) && el.duration > 0) handlers.duration(item, el.duration); });
let lastTime = 0, brokeAt = -1e9;
el.addEventListener('timeupdate', () => { if (mode === 'song') { lastTime = el.currentTime; handlers.progress(); } });
el.addEventListener('ended', () => { want = false; if (mode === 'song') handlers.progress(); });
// A pause we didn't ask for: a phone call, unplugged headphones, or the system's own controls.
el.addEventListener('pause', () => {
  if (mode === 'idle' || !want || el.ended || (el.duration && el.currentTime > el.duration - 0.3)) return;
  want = false;
  handlers.pause();
});
el.addEventListener('play', () => { if (mode !== 'idle' && !want) { want = true; handlers.play(); } });
el.addEventListener('error', () => {
  if (mode !== 'song' || !el.getAttribute('src')) return;
  // Not the song's fault: the way out broke, as when earbuds connect at the wrong moment. Open it again.
  if (/audio.?render/i.test(el.error?.message) && performance.now() - brokeAt > 3000) { brokeAt = performance.now(); const again = want; setSource(el.src, lastTime); if (again) start(); return; }
  const next = urls.shift();
  if (next) { const again = want; setSource(next, startAt); if (again) start(); return; } // the next mirror
  handlers.error(item);
});

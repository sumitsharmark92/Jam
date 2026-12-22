// Films people play from their own copy. Nothing is uploaded or passed on: the room only knows a name and a length,
// and each browser plays the file its owner picked, in step with everyone else.
import { emit } from '../core/bus.js';

const copies = new Map(); // the film's id in the room -> { url, name }
export const getCopy = ref => copies.get(ref) || null;
export function useCopy(ref, file) {
  const old = copies.get(ref);
  if (old) URL.revokeObjectURL(old.url);
  copies.set(ref, { url: URL.createObjectURL(file), name: file.name });
  emit('copy:ready', ref);
}
/** What a video file is: its length, and whether this browser can show its picture. */
export function lookAtFilm(file) {
  return new Promise(done => {
    const v = document.createElement('video'), url = URL.createObjectURL(file);
    const end = r => { clearTimeout(late); URL.revokeObjectURL(url); v.removeAttribute('src'); done(r); };
    const late = setTimeout(() => end({ duration: 0, picture: false }), 12000);
    v.preload = 'metadata'; v.muted = true;
    v.onloadedmetadata = () => end({ duration: Number.isFinite(v.duration) ? v.duration : 0, picture: v.videoWidth > 0 });
    v.onerror = () => end({ duration: 0, picture: false });
    v.src = url;
  });
}
/** "Sholay.1975.1080p.BluRay.x264.mkv" is Sholay (1975). */
export function filmTitle(name) {
  const base = name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  const tech = base.search(/\s[[(]?(?:(?:480|540|720|1080|2160)[pi]\b|4k\b|uhd\b|blu-?ray|b[rd]rip|web-?(?:rip|dl)?\b|hdtv|dvd(?:rip|scr)?\b|x26[45]|h ?26[45]|hevc|av1\b|aac\b|ddp?\b)/i);
  const front = tech > 0 ? base.slice(0, tech) : base, year = [...front.matchAll(/\s[[(]?((?:19|20)\d\d)[\])]?(?=\s|$)/g)].at(-1); // the last one: "Blade Runner 2049" has a year in its name
  const title = (year ? front.slice(0, year.index) : front).trim();
  return `${title || 'A film'}${year ? ` (${year[1]})` : ''}`.slice(0, 120);
}
/** Subtitles in the format browsers read. Most files people have are .srt, which is nearly the same. */
export function toVtt(text) {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (/^WEBVTT/.test(t)) return t;
  return `WEBVTT\n\n${t.replace(/(\d{1,2}:\d\d:\d\d),(\d{3})/g, '$1.$2')}\n`;
}

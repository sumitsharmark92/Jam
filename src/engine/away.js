// While a video can't play. YouTube has to stop when somebody switches to another app or locks the phone; that's its rule, and
// OneMeet keeps to it. So that it isn't silent, other music takes over on this phone alone until they're back: songs from Audius,
// first the ones that are in the room's queue anyway, or a radio station. (The takeover controller is the owner's idea.)
// In the Android app there's a second way: taking the video along in a small window (background.js).
import { store } from '../utils/storage.js';
import { keyOf } from '../utils/media.js';

const FRESH_MS = 60 * 60 * 1000;
let songs = [], stations = [], askedAt = 0, up = null, given = false;
const heard = new Set();

export const awayOn = () => store.get('jam:away') !== '0';
export const setAway = on => store.set('jam:away', on ? '1' : '0');

/** Looks for music while there's time for it: a video is on, and they're still watching. */
export function warmAway() {
  if (!awayOn() || Date.now() - askedAt < FRESH_MS) return;
  askedAt = Date.now();
  const get = shelf => fetch(`/api/browse?shelf=${shelf}`).then(r => r.json()).then(r => (r?.items || []).filter(t => t.type === 'audio' && t.url)).catch(() => []);
  Promise.all([get('desi'), get('radio:bollywood')]).then(([a, b]) => {
    if (a.length) songs = a.sort(() => Math.random() - 0.5);
    if (b.length) stations = b;
    if (!a.length && !b.length) askedAt = Date.now() - FRESH_MS + 30000; // try again soon
  });
}
/** The song that would take over now. It stays the same until it's used, so it's loaded only once. */
export function comingAway(queue = []) {
  if (!awayOn()) return null;
  if (up && !heard.has(up.key)) return up;
  const pick = [...queue.filter(t => t?.src === 'audius' && t.type === 'audio' && !t.live), ...songs].find(t => !heard.has(keyOf(t))) || stations[0] || songs[Math.floor(Math.random() * songs.length)];
  return (up = pick ? { ...pick, id: `away-${keyOf(pick)}`, key: keyOf(pick) } : null);
}
/** Takes it: the next question gets another one. Null when there's nothing, or this phone doesn't allow it. */
export function takeAway(queue) {
  const t = given ? null : comingAway(queue);
  if (!t) return null;
  if (!t.live) { heard.add(t.key); if (heard.size > 60) heard.delete(heard.values().next().value); }
  up = null;
  return t;
}
/** The phone won't start sound by itself, or nothing loads: stay quiet until they're back. */
export const giveUpAway = () => { given = true; };
export const backAgain = () => { given = false; };

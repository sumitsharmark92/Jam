// Covers of songs from people's own phones. The room only names them (~ and a fingerprint, see server/rooms/covers.js).
// Each picture is fetched once, when it's about to be seen, and kept for as long as the page is open.
import { ask, socket } from './socket.js';
import { on } from './bus.js';
import { S } from './state.js';
import { namedPictures } from '../utils/pictures.js';

const MOST = 400;          // pictures kept, about 6 MB
const TRIES = 5;
const have = new Map();    // name -> picture
const wanted = new Map();  // name -> { tries, at: not before, promise, done }
const wait = ms => new Promise(r => setTimeout(r, ms));
const keep = (name, picture) => { have.delete(name); have.set(name, picture); if (have.size > MOST) have.delete(have.keys().next().value); };

let busy = false;
/** A few at a time, one after the other: "pause" and "next" must never wait behind pictures. */
async function fetchThem() {
  if (busy) return;
  busy = true;
  while (wanted.size && S.roomCode) {
    const now = Date.now(), names = [...wanted].filter(([, w]) => w.at <= now).slice(0, 6).map(([name]) => name);
    if (!names.length || !socket.connected) { await wait(500); continue; }
    const r = await ask('covers:get', { names, again: names.filter(n => wanted.get(n).tries) });
    if (r?.offline) continue;
    for (const name of names) {
      const w = wanted.get(name), picture = r?.covers?.[name];
      if (!w) continue;
      if (picture) keep(name, picture);
      else if (++w.tries < TRIES) { w.at = Date.now() + 2000 * w.tries; continue; } // whoever added the song may still be sending it
      wanted.delete(name);
      w.done(picture || '');
    }
  }
  busy = false;
}
function want(name) {
  if (have.has(name)) return Promise.resolve(have.get(name));
  if (!S.roomCode) return Promise.resolve('');
  let w = wanted.get(name);
  if (!w) {
    w = { tries: 0, at: 0 };
    w.promise = new Promise(done => { w.done = done; });
    wanted.set(name, w);
    fetchThem();
  }
  return w.promise;
}
on('room:left', () => { for (const w of wanted.values()) w.done(''); wanted.clear(); });

// Pictures in a long list wait until they're nearly in view.
const views = new WeakMap(); // image -> what to do once it's seen
const watching = 'IntersectionObserver' in window ? new IntersectionObserver(list => {
  for (const { isIntersecting, target } of list) if (isIntersecting) { watching.unobserve(target); views.get(target)?.(); }
}, { rootMargin: '200px' }) : null;
const nearlySeen = img => (img.loading === 'lazy' && watching ? new Promise(done => { views.set(img, done); watching.observe(img); }) : Promise.resolve());

namedPictures({
  now: name => { if (!have.has(name)) want(name); return have.get(name) || ''; },
  soon: (name, img) => (have.has(name) ? Promise.resolve(have.get(name)) : nearlySeen(img).then(() => want(name))),
});

// ---------- songs from this phone ----------
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const nameOf = async picture => `~${hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(picture))).slice(0, 16)}`;
async function send(pictures) {
  for (let i = 0; i < pictures.length; i += 8) if (!(await ask('covers:put', { covers: pictures.slice(i, i + 8) }))?.ok) return;
}
/** Songs from this phone, ready to go into the room: they name their covers. `follow()` sends the pictures after them. */
export async function nameCovers(tracks) {
  const pictures = new Map(), named = [];
  for (const t of tracks) {
    if (!t.art?.startsWith('data:')) { named.push(t); continue; }
    if (!window.crypto?.subtle) { named.push(tracks.length > 5 ? { ...t, art: '' } : t); continue; } // a page without https
    const name = await nameOf(t.art);
    keep(name, t.art); pictures.set(name, t.art);
    named.push({ ...t, art: name });
  }
  const [first, ...rest] = pictures.values();
  if (first) send([first]); // the one that may start right now goes ahead
  return { tracks: named, follow: () => send(rest) };
}
/** The server lost some pictures. Whichever of them are here go back, each at most once a minute. */
const given = new Map(); // name -> when
socket.on('covers:wanted', ({ names }) => {
  const now = Date.now(), list = names.filter(n => have.has(n) && now - (given.get(n) || 0) > 60000);
  for (const n of list) given.set(n, now);
  send(list.map(n => have.get(n)));
});

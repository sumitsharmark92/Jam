// Your library: liked songs, playlists and what you've listened to. Kept on this device and, when you're
// signed in, in your account, so it follows you to your other devices.
// Sends: library:change, rooms:known
import { emit, on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { configReady } from '../../core/config.js';
import { accountsOn, accountsReady, api, signedIn } from '../../core/account.js';
import { recentRooms, setRecentRooms, store } from '../../utils/storage.js';
import { friends, setFriends } from '../friends/store.js';
import { parties, setParties } from '../party/store.js';
import { keyOf, listed, ownFile, playsLocked, slim, unknown } from '../../utils/media.js';
import { songOf, songWord } from '../../../shared/invite.js';
import { toFind } from '../bring/read.js';
import { toast } from '../../ui/toast.js';

const KEY = 'jam:library';
// Songs known only by name are kept as [title, artist, seconds, where they are in Spotify, the day there was no match]: a whole
// Spotify library is thousands of them.
const short = t => (unknown(t) ? [t.title, t.author, ...(t.duration || t.sp || t.none ? [t.duration || 0] : []), ...(t.sp || t.none ? [t.sp || ''] : []), ...(t.none ? [t.none] : [])] : t);
/** The name it was listed as, with nothing found for it. (Did the list say who it's by? If not, what was found said it.) */
const nameOnly = t => toFind({ title: t.title, artist: listed(t).endsWith('~') ? '' : t.author || '', duration: unknown(t) ? t.duration : 0, sp: t.sp });
const long = t => (Array.isArray(t) ? { ...toFind({ title: String(t[0] || ''), artist: String(t[1] || ''), duration: Number(t[2]) || 0, sp: String(t[3] || '') }), ...(Number(t[4]) ? { none: Number(t[4]) } : {}) }
  : t?.src === 'youtube' && t.was && !t.picked ? { ...nameOnly(t), at: t.at } : t); // (an older version put videos there by itself)
const each = (l, how) => ({ ...l, liked: (l.liked || []).map(how), playlists: (l.playlists || []).map(p => ({ ...p, items: (p.items || []).map(how) })) });
let lib = { history: [], at: 0, ...each(store.json(KEY, {}), long) };
let likes = new Set(lib.liked.map(keyOf)), size = 1;

function save({ quiet = false, found = null } = {}) {
  lib.at = Date.now();
  likes = new Set(lib.liked.map(keyOf));
  const text = JSON.stringify(each(lib, short));
  size = text.length;
  store.set(KEY, text);
  emit('library:change', { found });
  if (!quiet) changedHere(found ? 8000 : undefined);
}
export const library = () => lib;
export const isLiked = t => likes.has(keyOf(t));
/** Returns true when the song is now liked. */
export function toggleLike(t) {
  const k = keyOf(t), had = likes.has(k);
  lib.liked = had ? lib.liked.filter(x => keyOf(x) !== k) : [{ ...slim(t), at: Date.now() }, ...lib.liked].slice(0, 1000);
  save();
  return !had;
}
export function addHistory(t) {
  if (!t || t.hidden || ownFile(t)) return;
  const k = keyOf(t);
  if (lib.history[0] && keyOf(lib.history[0]) === k) return;
  lib.history = [{ ...slim(t), at: Date.now() }, ...lib.history.filter(x => keyOf(x) !== k)].slice(0, 200);
  save({ quiet: true });
  changedHere(60000 * Math.min(15, Math.ceil(size / 200000))); // no hurry, and even less with many playlists: it all travels each time
}
/** What a room of mine can begin with: a song I like, or what I heard last. Anybody can play it, and with the phone locked. */
export function toBeginWith() {
  const fits = t => songWord(t) && playsLocked(t) && !t.live, liked = lib.liked.filter(fits);
  return songOf(songWord(liked[Math.floor(Math.random() * liked.length)] || lib.history.find(fits)));
}
export const clearHistory = () => { lib.history = []; save(); };

// ---------- playlists ----------
const MOST_SONGS = 2000;
const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const playlist = id => lib.playlists.find(p => p.id === id);
export function createPlaylist(name, items = []) {
  const p = { id: newId(), name: name.trim().slice(0, 60) || 'New playlist', at: Date.now(), items: items.map(slim) };
  lib.playlists = [p, ...lib.playlists].slice(0, 200);
  save();
  return p;
}
/** Playlists from elsewhere, just as they were: names, songs, order. One that was brought before is brought up to date,
 *  and the songs that have been found since stay found. Liked songs join the liked songs. */
export function bringPlaylists(lists, from) {
  const made = [];
  for (const { name, liked, items, sp } of [...lists].reverse()) {
    if (liked) { const have = new Set(lib.liked.map(t => keyOf(t)).concat(lib.liked.map(t => t.was || ''))); lib.liked = [...lib.liked, ...items.filter(t => !have.has(keyOf(t))).map(t => ({ ...slim(t), at: 1 }))].slice(0, 1000); continue; }
    const old = lib.playlists.find(p => p.from === from && p.name === name), found = new Map((old?.items || []).filter(t => t.was || t.none).map(t => [listed(t), t]));
    const p = { id: old?.id || newId(), name: name.slice(0, 60), at: Date.now(), from, ...(sp || old?.sp ? { sp: sp || old.sp } : {}), items: items.slice(0, MOST_SONGS).map(t => (found.has(keyOf(t)) ? { ...found.get(keyOf(t)), ...(t.sp ? { sp: t.sp } : {}) } : slim(t))) };
    lib.playlists = [p, ...lib.playlists.filter(x => x !== old)].slice(0, 200);
    made.unshift(p);
  }
  save();
  return made;
}
const today = () => Math.floor(Date.now() / 864e5);
const AGAIN = 7, NEVER = 99999; // days. New music comes to Audius all the time; but what somebody has looked through themselves isn't asked for again
/** There's no match for this name, as far as anybody knows. */
export const noMatch = t => unknown(t) && !!t.none && today() - t.none < AGAIN;
const plain = s => String(s || '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** A song from a list with its music: under the name it's listed as, in its old place. */
export function asListed(t, track) {
  const by = listed(t).endsWith('~') ? '' : t.author, other = plain(track.title) !== plain(t.title) || (by && plain(track.author) !== plain(by));
  return { ...slim(track), title: t.title, author: by || track.author || '', was: listed(t), ...(other ? { plays: [track.title, track.author || ''] } : {}), ...(t.sp ? { sp: t.sp } : {}) };
}
const news = new Map(); // what it's listed as -> { track, picked }
let writing = 0;
/** A name on a list was looked up: here's its song, or there is none (`track` null). It counts everywhere the name stands. A long
 *  list finds many at once, so they're written down together. `picked`: somebody chose it with Swap, or none of what there is. Then
 *  it counts at once, and no search puts anything else there. */
export function foundSong(name, track, { picked = false } = {}) {
  if (!name) return;
  news.set(name, { track, picked });
  clearTimeout(writing);
  if (picked) writeFound(); else writing = setTimeout(writeFound, 500);
}
function writeFound() {
  const found = new Map(news);
  let n = 0;
  news.clear();
  const put = t => {
    const f = found.get(listed(t));
    if (!f || (t.picked && !f.picked)) return t;
    n++;
    return f.track ? { ...asListed(t, f.track), at: t.at, ...(f.picked ? { picked: 1 } : {}) } : { ...nameOnly(t), at: t.at, none: f.picked ? NEVER : today() };
  };
  lib.liked = lib.liked.map(put);
  for (const p of lib.playlists) if (p.items.some(t => found.has(listed(t)))) p.items = p.items.map(put);
  if (n) save({ found });
}
/** Returns false when the song was already there. */
export function addToPlaylist(id, t) {
  const p = playlist(id);
  if (!p || p.items.some(x => keyOf(x) === keyOf(t))) return false;
  p.items = [...p.items, slim(t)].slice(0, MOST_SONGS);
  p.at = Date.now();
  save();
  return true;
}
export function removeFromPlaylist(id, t) { const p = playlist(id); if (p) { p.items = p.items.filter(x => keyOf(x) !== keyOf(t)); p.at = Date.now(); save(); } }
export function movePlaylistSong(id, from, to) { const p = playlist(id); if (p && p.items[from] && to >= 0 && to < p.items.length) { p.items.splice(to, 0, ...p.items.splice(from, 1)); save(); } }
export function renamePlaylist(id, name) { const p = playlist(id); if (p && name.trim()) { p.name = name.trim().slice(0, 60); save(); } }
export function deletePlaylist(id) { lib.playlists = lib.playlists.filter(p => p.id !== id); save(); }
export function wipeLibrary() { lib = { liked: [], playlists: [], history: [], at: 0 }; save({ quiet: true }); }

// ---------- the same library on every device ----------
// With an account: one document holds your library, friends, parties and recent rooms. If this device changed nothing
// since the last time, the account's copy is simply taken over; if both changed, they're joined and nothing is lost.
// With Google sign-in (a site without accounts) only the library is kept, on the server's own storage.
let timer, busy = null, pulledAt = 0, told = false;
const canSync = () => (accountsOn() ? signedIn() : !!S.session && S.config.sync);
const mineAlone = () => !accountsOn();
const google = (method, body) => fetch('/api/library', { method, headers: { authorization: `Bearer ${S.session}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const bundle = () => ({ ...each(lib, short), friends: friends(), parties: parties(), rooms: recentRooms() });
const DIRTY = 'jam:dirty', OWNER = 'jam:owner';

function changedHere(wait = 1500) {
  if (applying) return;
  store.set(DIRTY, '1');
  if (!canSync()) return;
  clearTimeout(timer);
  timer = setTimeout(saveLibraryNow, wait);
}
/** Sends what changed here, now. */
export async function saveLibraryNow() {
  clearTimeout(timer);
  if (!canSync() || store.get(DIRTY) !== '1') return;
  if (busy) await busy;
  busy = (async () => {
    store.del(DIRTY); // a change made while this is on its way marks it again
    let ok = false, much = false;
    try { const r = mineAlone() ? await google('PUT', each(lib, short)) : await api('library.save', { data: bundle() }); ok = r.ok; much = r.status === 413 || r.reason === 'too_big'; } catch { /* no connection */ }
    if (much) { if (!told) toast('Your library is too big for your account, so it stays on this device only. Fewer playlists would fit.', { ms: 9000 }); told = true; store.set(DIRTY, '1'); return; } // trying again wouldn't help
    if (!ok) { store.set(DIRTY, '1'); clearTimeout(timer); timer = setTimeout(saveLibraryNow, 60000); }
  })();
  try { await busy; } finally { busy = null; }
}
let applying = false;
const newestFirst = (a, b, key, most) => [...new Map([...a, ...b].sort((x, y) => (y.at || 0) - (x.at || 0)).map(t => [key(t), t]).reverse()).values()].sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, most);
function take(far, { join }) {
  applying = true;
  try {
    far = { ...far, ...each({ liked: Array.isArray(far.liked) ? far.liked : [], playlists: Array.isArray(far.playlists) ? far.playlists : [] }, long) };
    const list = k => (Array.isArray(far[k]) ? far[k] : []), both = (a, b, key, most) => (join ? newestFirst(a, b, key, most) : b.slice(0, most));
    lib = { liked: both(lib.liked, list('liked'), keyOf, 1000), history: both(lib.history, list('history'), keyOf, 200), playlists: both(lib.playlists, list('playlists'), p => p.id, 200), at: Date.now() };
    save({ quiet: true });
    if (mineAlone()) return;
    setFriends(both(friends(), list('friends'), f => f.key, 200));
    setParties(both(parties(), list('parties'), p => p.code, 20));
    setRecentRooms(both(recentRooms(), list('rooms'), r => r.code, 6));
    emit('rooms:known');
  } finally { applying = false; }
}
/** Brings this device and your account together. */
export async function pullLibrary() {
  if (!canSync()) return;
  if (mineAlone()) {
    try { const { library: far } = await (await google('GET')).json(); if (far) take(far, { join: true }); store.set(DIRTY, '1'); await saveLibraryNow(); } catch { /* offline: try again next time */ }
    return;
  }
  const me = S.account.id, was = store.get(OWNER);
  const r = await api('library');
  if (!r.ok || S.account?.id !== me) return;
  pulledAt = Date.now();
  const join = was === me ? store.get(DIRTY) === '1' : !was; // things from before you had an account come along; someone else's don't
  if (r.data) take(r.data, { join }); else if (was && was !== me) take({}, { join: false });
  store.set(OWNER, me);
  if (join || !r.data) { store.set(DIRTY, '1'); await saveLibraryNow(); }
}
export const deleteRemoteLibrary = () => (mineAlone() && canSync() ? google('DELETE').catch(() => {}) : Promise.resolve());
Promise.all([configReady, accountsReady]).then(pullLibrary);
on('me:signedin', pullLibrary);
on('account:in', pullLibrary);
for (const e of ['friends:change', 'parties:change']) on(e, () => changedHere());
on('room:entered', () => changedHere(5000));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (news.size) writeFound(); saveLibraryNow(); } // leaving: send the last changes
  else if (!mineAlone() && Date.now() - pulledAt > 10 * 60000) pullLibrary();
});
if (window.__jam) window.__jam.like = toggleLike; // for the tests

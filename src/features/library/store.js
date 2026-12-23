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
import { keyOf, ownFile, slim } from '../../utils/media.js';

const KEY = 'jam:library';
let lib = { liked: [], playlists: [], history: [], at: 0, ...store.json(KEY, {}) };
let likes = new Set(lib.liked.map(keyOf));

function save({ quiet = false } = {}) {
  lib.at = Date.now();
  likes = new Set(lib.liked.map(keyOf));
  store.set(KEY, JSON.stringify(lib));
  emit('library:change');
  if (!quiet) push();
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
  changedHere(60000); // no hurry
}
export const clearHistory = () => { lib.history = []; save(); };

// ---------- playlists ----------
const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const playlist = id => lib.playlists.find(p => p.id === id);
export function createPlaylist(name, items = []) {
  const p = { id: newId(), name: name.trim().slice(0, 60) || 'New playlist', at: Date.now(), items: items.map(slim) };
  lib.playlists = [p, ...lib.playlists].slice(0, 100);
  save();
  return p;
}
/** Returns false when the song was already there. */
export function addToPlaylist(id, t) {
  const p = playlist(id);
  if (!p || p.items.some(x => keyOf(x) === keyOf(t))) return false;
  p.items = [...p.items, slim(t)].slice(0, 500);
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
let timer, busy = null, pulledAt = 0;
const canSync = () => (accountsOn() ? signedIn() : !!S.session && S.config.sync);
const mineAlone = () => !accountsOn();
const google = (method, body) => fetch('/api/library', { method, headers: { authorization: `Bearer ${S.session}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const bundle = () => ({ ...lib, friends: friends(), parties: parties(), rooms: recentRooms() });
const DIRTY = 'jam:dirty', OWNER = 'jam:owner';

function changedHere(wait = 1500) {
  if (applying) return;
  store.set(DIRTY, '1');
  if (!canSync()) return;
  clearTimeout(timer);
  timer = setTimeout(saveLibraryNow, wait);
}
function push() { changedHere(); }
/** Sends what changed here, now. */
export async function saveLibraryNow() {
  clearTimeout(timer);
  if (!canSync() || store.get(DIRTY) !== '1') return;
  if (busy) await busy;
  busy = (async () => {
    store.del(DIRTY); // a change made while this is on its way marks it again
    let ok = false;
    try { ok = mineAlone() ? (await google('PUT', lib)).ok : (await api('library.save', { data: bundle() })).ok; } catch { /* no connection */ }
    if (!ok) { store.set(DIRTY, '1'); clearTimeout(timer); timer = setTimeout(saveLibraryNow, 60000); }
  })();
  try { await busy; } finally { busy = null; }
}
let applying = false;
const newestFirst = (a, b, key, most) => [...new Map([...a, ...b].sort((x, y) => (y.at || 0) - (x.at || 0)).map(t => [key(t), t]).reverse()).values()].sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, most);
function take(far, { join }) {
  applying = true;
  try {
    const list = k => (Array.isArray(far[k]) ? far[k] : []), both = (a, b, key, most) => (join ? newestFirst(a, b, key, most) : b.slice(0, most));
    lib = { liked: both(lib.liked, list('liked'), keyOf, 1000), history: both(lib.history, list('history'), keyOf, 200), playlists: both(lib.playlists, list('playlists'), p => p.id, 100), at: Date.now() };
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
  if (document.hidden) saveLibraryNow(); // leaving: send the last changes
  else if (!mineAlone() && Date.now() - pulledAt > 10 * 60000) pullLibrary();
});
if (window.__jam) window.__jam.like = toggleLike; // for the tests

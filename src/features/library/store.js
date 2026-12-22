// Your library: liked songs, playlists and what you've listened to. Kept on this device; when you're
// signed in (and the server has storage) it also follows you to your other devices.
// Sends: library:change
import { emit, on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { configReady } from '../../core/config.js';
import { store } from '../../utils/storage.js';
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

// ---------- sync between devices ----------
let timer;
const canSync = () => !!S.session && S.config.sync;
const call = (method, body) => fetch('/api/library', { method, headers: { authorization: `Bearer ${S.session}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
function push() {
  if (!canSync()) return;
  clearTimeout(timer);
  timer = setTimeout(() => call('PUT', lib).catch(() => {}), 1500);
}
/** Joins this device's library with the one kept on the server. Nothing liked anywhere is lost. */
export async function pullLibrary() {
  if (!canSync()) return;
  try {
    const { library: far } = await (await call('GET')).json();
    if (far) {
      const both = (a, b) => [...new Map([...a, ...b].sort((x, y) => (y.at || 0) - (x.at || 0)).map(t => [keyOf(t), t])).values()];
      const lists = new Map(far.playlists.map(p => [p.id, p]));
      for (const p of lib.playlists) if (!lists.has(p.id) || lists.get(p.id).at < p.at) lists.set(p.id, p);
      lib = { liked: both(lib.liked, far.liked), history: both(lib.history, far.history).slice(0, 200), playlists: [...lists.values()].sort((a, b) => b.at - a.at), at: Date.now() };
    }
    save();
  } catch { /* offline: try again next time */ }
}
export const deleteRemoteLibrary = () => (canSync() ? call('DELETE').catch(() => {}) : Promise.resolve());
configReady.then(pullLibrary);
on('me:signedin', pullLibrary);

// Songs from this device, kept in the browser's own storage so they're here next time. Never uploaded.
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('jamroom', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('songs', { keyPath: 'ref' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const run = async (mode, fn) => {
  const db = await open();
  try { return await new Promise((ok, no) => { const tx = db.transaction('songs', mode), r = fn(tx.objectStore('songs')); tx.oncomplete = () => ok(r?.result); tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error); }); } finally { db.close(); }
};
export const saveSong = (song, blob) => run('readwrite', s => s.put({ ...song, blob, at: Date.now() }));
export const savedSongs = () => run('readonly', s => s.getAll()).then(l => (l || []).sort((a, b) => b.at - a.at)).catch(() => []);
export const savedSong = ref => run('readonly', s => s.get(ref)).catch(() => null);
export const removeSong = ref => run('readwrite', s => s.delete(ref));
export const clearSongs = () => run('readwrite', s => s.clear()).catch(() => {});

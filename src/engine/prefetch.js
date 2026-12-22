// Loads the next songs early, whole, into memory. The change from one song to the next is then instant,
// and a phone can finish the current song and start the next with no signal at all.
import { getFile, fetchFile } from './files.js';
import { getCopy } from './copies.js';
import { keyOf } from '../utils/media.js';

const MAX_BYTES = 60 * 1024 * 1024;
const cache = new Map(); // key -> { url, state: loading | ready | direct, stop }

const drop = key => {
  const c = cache.get(key);
  if (!c) return;
  c.stop?.abort();
  if (c.url) setTimeout(() => URL.revokeObjectURL(c.url), 5000);
  cache.delete(key);
};

async function download(item, entry) {
  const r = await fetch(item.url, { signal: entry.stop.signal, credentials: 'omit' });
  if (!r.ok) throw new Error(String(r.status));
  if (Number(r.headers.get('content-length')) > MAX_BYTES) throw new Error('too big');
  const parts = [];
  let bytes = 0;
  for (const reader = r.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > MAX_BYTES) { entry.stop.abort(); throw new Error('too big'); }
    parts.push(value);
  }
  return new Blob(parts, { type: r.headers.get('content-type')?.startsWith('audio/') ? r.headers.get('content-type') : 'audio/mpeg' });
}

/** Tell it which songs are coming. Keeps those (and what's playing) and forgets the rest. */
export function prepare(current, next) {
  const keep = new Set([current && keyOf(current), ...next.map(keyOf)]);
  for (const key of cache.keys()) if (!keep.has(key)) drop(key);
  for (const item of next) {
    const key = keyOf(item);
    if (item.live || item.type !== 'audio' || cache.has(key)) continue;
    if (item.src === 'file') { fetchFile(item).catch(() => {}); continue; }
    if (!item.url) continue;
    const entry = { url: '', state: 'loading', stop: new AbortController() };
    cache.set(key, entry);
    download(item, entry).then(blob => {
      if (cache.get(key) !== entry) return;
      entry.blob = blob;
      entry.url = URL.createObjectURL(blob);
      entry.state = 'ready';
    }).catch(() => { if (cache.get(key) === entry) entry.state = 'direct'; }); // plays straight from its address instead
    break; // one download at a time, in order
  }
}
export const isReady = item => (item?.src === 'file' ? !!getFile(item.ref) : cache.get(keyOf(item || {}))?.state === 'ready');
export const waitingFor = () => [...cache.values()].some(c => c.state === 'loading');

/** The best address for a song right now: already in memory, or straight from its source. */
export function sourceFor(item) {
  if (item.src === 'file') return getFile(item.ref)?.url || '';
  if (item.src === 'copy') return getCopy(item.ref)?.url || '';
  return cache.get(keyOf(item))?.url || item.url;
}
/** The whole song as bytes, for loud mode: from memory when it's here already. */
export async function bytesOf(item) {
  const blob = item.src === 'file' ? getFile(item.ref)?.blob : cache.get(keyOf(item))?.blob;
  if (blob) return blob.arrayBuffer();
  if (item.src === 'file') throw new Error('not here yet');
  const r = await fetch(item.url, { credentials: 'omit' });
  if (!r.ok) throw new Error(String(r.status));
  return r.arrayBuffer();
}
export function clearPrefetch() { for (const key of [...cache.keys()]) drop(key); }

// Shared by every music source: JSON requests with a timeout, and a small cache that also
// joins identical requests and keeps serving the last good answer when a provider is down.
import { config } from '../config.js';
import { count, timing } from '../log.js';
import { asking } from '../visitors.js';

export const APP = 'Humtaal';
const UA = `${APP}/${config.version} (group listening web app)`;

export async function fetchJson(url, { timeout = 6000, headers = {}, source = 'http' } = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': UA, ...headers }, signal: AbortSignal.timeout(timeout) });
    if (!r.ok) throw Object.assign(new Error(`${source} answered ${r.status}`), { status: r.status });
    return await r.json();
  } catch (e) {
    count(`source_errors_${source}`);
    throw e;
  } finally {
    count(`source_requests_${source}`);
    timing(`source_${source}`, Date.now() - t0);
  }
}

/** Refused, because this person (or everyone together) has asked for a lot already. */
export const tooMany = () => { count('lookups_refused'); return Object.assign(new Error('Too many questions are waiting'), { busy: true }); };
/** A line for questions to one provider, which go out `gapMs` apart. Whoever is asking has a place of their own in it, and
 *  the places take turns: somebody who adds a thousand songs waits for their own songs, and everyone else's search goes next. */
export function fairLine(gapMs, { each = 60, all = 600 } = {}) {
  const places = new Map(); // who -> their waiting questions; first in the Map is next
  let size = 0, timer = null, last = 0;
  const next = () => {
    const [who, waiting] = places.entries().next().value;
    places.delete(who);
    const go = waiting.shift();
    if (waiting.length) places.set(who, waiting); // to the end of the round
    size--; last = Date.now();
    timer = size ? setTimeout(next, gapMs) : null;
    go();
  };
  return () => new Promise((go, no) => {
    const who = asking.getStore() || '', waiting = places.get(who) || [];
    if (waiting.length >= each || size >= all) return no(tooMany());
    waiting.push(go); size++;
    places.set(who, waiting);
    timer ||= setTimeout(next, Math.max(0, last + gapMs - Date.now()));
  });
}

const cache = new Map(); // key -> { at, value, pending }
export async function cached(key, ttlMs, load) {
  const hit = cache.get(key);
  const now = Date.now();
  if (hit?.value !== undefined && now - hit.at < ttlMs) return hit.value;
  if (hit?.pending) return hit.pending;
  const entry = hit || { at: 0, value: undefined };
  entry.pending = load().then(v => {
    entry.value = v; entry.at = Date.now();
    return v;
  }).catch(e => {
    if (entry.value !== undefined && now - entry.at < 24 * 3600 * 1000) return entry.value; // better old than nothing
    cache.delete(key);
    throw e;
  }).finally(() => { entry.pending = null; });
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > 800) cache.delete(cache.keys().next().value);
  return entry.pending;
}

// Songs we've shown lately, so adding one doesn't need another request to its provider.
const known = new Map();
export function remember(tracks) {
  for (const t of tracks) {
    const k = `${t.src}:${t.ref}`;
    known.delete(k);
    known.set(k, t);
  }
  while (known.size > 6000) known.delete(known.keys().next().value);
  return tracks;
}
export const recall = (src, ref) => known.get(`${src}:${ref}`) || null;

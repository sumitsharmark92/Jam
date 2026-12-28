// Shared by every music source: questions to the few services we know, and a small cache that joins identical questions and
// keeps serving the last good answer when a service is slow or down.
import { config } from '../config.js';
import { carefully } from '../breaker.js';
import { count, timing } from '../log.js';
import { whoAsks } from '../visitors.js';

export const APP = 'OneMeet';
export const UA = `${APP}/${config.version} (group listening web app)`;
const LARGEST = 5e6; // bytes in one answer. The longest list of songs is a tenth of that
const STEPS = 4;     // how often a service may send us on to another address

const originOf = url => { try { return new URL(url).origin; } catch { return ''; } };
/** The services this server asks. It never goes anywhere else, whatever a link says or an answer points to. */
const OURS = new Set([...config.audiusHosts, ...config.radioHosts, 'https://www.googleapis.com', 'https://www.youtube.com', 'https://open.spotify.com', 'https://api.jamendo.com'].map(originOf));

async function readUpTo(r, most) {
  const parts = [];
  let size = 0;
  for await (const part of r.body || []) {
    size += part.length;
    if (size > most) throw new Error('its answer is far too long');
    parts.push(part);
  }
  return Buffer.concat(parts).toString();
}
async function ask(url, options) {
  const from = originOf(url);
  for (let step = 0; step < STEPS; step++) {
    if (!OURS.has(originOf(url))) throw Object.assign(new Error('that address isn’t one of ours'), { status: 400 });
    const r = await fetch(url, { ...options, headers: { ...options.headers, ...(originOf(url) === from ? options.secret : {}) }, redirect: 'manual' });
    const to = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!to) return r;
    r.body?.cancel().catch(() => {});
    const next = new URL(to, url);
    if (next.host === new URL(url).host) next.protocol = new URL(url).protocol; // (some name themselves http behind their proxy)
    url = next.href;
  }
  throw new Error('it sends us round in circles');
}
/** A JSON answer from one of the services above. `headers` go to that service alone, not to where it may send us on. */
export async function fetchJson(url, { timeout = 6000, headers = {}, source = 'http' } = {}) {
  const t0 = Date.now(), { host } = new URL(url);
  try {
    return await carefully(host, async () => {
      const r = await ask(url, { headers: { accept: 'application/json', 'user-agent': UA }, secret: headers, signal: AbortSignal.timeout(timeout) });
      if (!r.ok) { r.body?.cancel().catch(() => {}); throw Object.assign(new Error(`${source} answered ${r.status}`), { status: r.status }); }
      return JSON.parse(await readUpTo(r, LARGEST));
    }, { trouble: e => !(e.status < 500) }); // "no such song" or "not so fast" is an answer too
  } catch (e) {
    if (!e.resting) count(`source_errors_${source}`);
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
    const who = whoAsks(), waiting = places.get(who) || [];
    if (waiting.length >= each || size >= all) return no(tooMany());
    waiting.push(go); size++;
    places.set(who, waiting);
    timer ||= setTimeout(next, Math.max(0, last + gapMs - Date.now()));
  });
}

const DAY = 24 * 3600 * 1000;
const cache = new Map(); // key -> { at, value, pending }
/** The answer to `load`, kept for `ttlMs`. For a day after that, whoever asks gets the old one at once, while a new one is on
 *  its way. So nobody waits for a slow service because of a list that everyone looks at, and one that's down goes unnoticed. */
export async function cached(key, ttlMs, load) {
  const entry = cache.get(key) || { at: 0, value: undefined, pending: null }, age = Date.now() - entry.at;
  if (entry.value !== undefined && age < ttlMs) return entry.value;
  entry.pending ||= load().then(v => { entry.value = v; entry.at = Date.now(); return v; }).finally(() => { entry.pending = null; });
  cache.delete(key); // to the end of the list: what nobody has asked for the longest goes first
  cache.set(key, entry);
  if (cache.size > 800) cache.delete(cache.keys().next().value);
  if (entry.value !== undefined && age < ttlMs + DAY) { entry.pending.catch(() => {}); return entry.value; }
  try { return await entry.pending; } catch (e) { if (entry.value === undefined) cache.delete(key); throw e; }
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

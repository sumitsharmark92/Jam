// Rate limits. The server decides every limit; the browser only shows friendly messages.
import { config } from './config.js';
import { seal } from './auth.js';
import { count } from './log.js';
import * as store from './store.js';
import { whoAsks } from './visitors.js';

/** Token bucket: bursts up to `capacity`, then `perSecond`. Costs one, unless told otherwise. Returns 0 when allowed, else ms to wait. */
export function bucket(capacity, perSecond) {
  let tokens = capacity, last = performance.now();
  return (cost = 1) => {
    const now = performance.now();
    tokens = Math.min(capacity, tokens + ((now - last) / 1000) * perSecond);
    last = now;
    if (tokens < cost) return Math.ceil(((cost - tokens) / perSecond) * 1000);
    tokens -= cost;
    return 0;
  };
}

/** So much for each visitor, in this copy of the server: `max` at once, and what they used comes back evenly over `windowMs`.
 *  Returns true when allowed. One small entry per visitor, however much they ask for. */
export function windowLimit(max, windowMs) {
  const seen = new Map(), cap = Math.round(max * config.limitScale); // visitor -> { used, at }
  const used = who => { const x = seen.get(who); return x ? Math.max(0, x.used - ((performance.now() - x.at) * cap) / windowMs) : 0; };
  const allow = (who, cost = 1) => {
    const before = used(who), ok = before + cost <= cap;
    seen.delete(who); // keep the map in "last used" order
    seen.set(who, { used: ok ? before + cost : before, at: performance.now() });
    if (seen.size > 5000) seen.delete(seen.keys().next().value);
    return ok;
  };
  allow.used = used;
  return allow;
}

/** A limit that all copies of the server keep together: `await allow(who)`. Storage only ever gets a mark that can't be turned
 *  back into an address or a person, and drops it by itself. While storage is away, each copy counts for itself.
 *  Most people never get near a limit, and nothing is written down about them: only whoever has used a quarter of it is counted
 *  together. So there's no extra wait for anybody else, and a crowd of strangers can't fill the storage with marks. */
export function sharedLimit(name, max, windowMs) {
  const here = windowLimit(max, windowMs), cap = Math.round(max * config.limitScale), few = cap / 4;
  const no = () => { count('limited', 1, { limit: name }); return false; };
  return async (who, cost = 1) => {
    if (!here(who, cost)) return no();
    const used = here.used(who);
    if (!store.enabled || used < few) return true;
    // The first time, everything so far counts; after that, only what's new.
    try { return await store.spend(`${name}:${seal(`limit:${name}:${who}`)}`, used - cost < few ? used : cost, cap, windowMs) || no(); } catch { return true; }
  };
}

/** What people may leave in the storage beside their rooms: covers, likes, addresses for notifications. There isn't much of it, and
 *  it's everyone's, so one address gets six million characters an hour. `await mayKeep(size)` asks for whoever the work at hand is for. */
const keeping = sharedLimit('kept', 6e6, 3600 * 1000);
export const mayKeep = size => keeping(whoAsks(), size);

/** People's own songs go from browser to browser. When that's impossible they pass through the server, which
 *  uses up its traffic, and free hosts have little of that. Returns false once today's share is used. */
const today = { day: '', bytes: 0 };
export function mayRelay(bytes) {
  const day = new Date().toISOString().slice(0, 10), max = config.relayMbPerDay * 1048576;
  if (today.day !== day) { today.day = day; today.bytes = 0; }
  if (max && today.bytes + bytes > max) return false;
  today.bytes += bytes;
  return true;
}

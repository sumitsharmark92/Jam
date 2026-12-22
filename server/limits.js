// Rate limits. The server decides every limit; the browser only shows friendly messages.
import { config } from './config.js';

/** Token bucket: bursts up to `capacity`, then `perSecond`. Returns 0 when allowed, else ms to wait. */
export function bucket(capacity, perSecond) {
  let tokens = capacity, last = Date.now();
  return () => {
    const now = Date.now();
    tokens = Math.min(capacity, tokens + ((now - last) / 1000) * perSecond);
    last = now;
    if (tokens < 1) return Math.ceil(((1 - tokens) / perSecond) * 1000);
    tokens -= 1;
    return 0;
  };
}

/** Sliding window per visitor: at most `max` actions per `windowMs`. Returns true when allowed. */
export function windowLimit(max, windowMs) {
  const seen = new Map(); // visitor -> timestamps
  const cap = Math.round(max * config.limitScale);
  return who => {
    const now = Date.now();
    const times = (seen.get(who) || []).filter(t => now - t < windowMs);
    if (times.length >= cap) { seen.set(who, times); return false; }
    times.push(now);
    seen.delete(who); // keep the map in "last used" order
    seen.set(who, times);
    if (seen.size > 5000) seen.delete(seen.keys().next().value);
    return true;
  };
}

/** Files and phone screens go from browser to browser. When that's impossible they pass through the server, which
 *  uses up its traffic, and free hosts have little of that. Returns false once today's share is used. */
const today = { day: '', bytes: 0 };
export function mayRelay(bytes) {
  const day = new Date().toISOString().slice(0, 10), max = config.relayMbPerDay * 1048576;
  if (today.day !== day) { today.day = day; today.bytes = 0; }
  if (max && today.bytes + bytes > max) return false;
  today.bytes += bytes;
  return true;
}

/** The visitor's address, for limits only. Never stored or logged. */
export const visitor = headersOwner => String(headersOwner.headers?.['x-forwarded-for'] || headersOwner.address || headersOwner.socket?.remoteAddress || '').split(',')[0].trim();

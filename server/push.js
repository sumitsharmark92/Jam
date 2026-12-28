// Notifications to people who aren't here right now (Web Push, RFC 8291 and 8292). Each browser gives an address at its own
// maker's service (Google, Mozilla, Apple, Microsoft); what we send there is encrypted so that only that browser can read it.
import crypto from 'node:crypto';
import { config } from './config.js';
import { carefully } from './breaker.js';
import { count } from './log.js';

const AGAIN_MS = 1000;

const b64 = x => Buffer.from(x).toString('base64url'), raw = s => Buffer.from(String(s || ''), 'base64url');
export const enabled = () => !!(config.pushPublic && config.pushPrivate);
// Only the known services: an address comes from a browser, and this server must not knock anywhere else.
const SERVICES = /^(fcm\.googleapis\.com|[\w.-]+\.push\.services\.mozilla\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w-]+\.notify\.windows\.com)$/;
/** A browser's subscription, if it's a genuine one: { endpoint, p256dh, auth }. */
export function readSubscription(s) {
  try {
    const u = new URL(s.endpoint), p256dh = String(s.keys.p256dh), auth = String(s.keys.auth);
    const known = u.protocol === 'https:' && !u.port && SERVICES.test(u.hostname) || config.pushTest && s.endpoint.startsWith(config.pushTest);
    if (!known || s.endpoint.length > 700 || raw(p256dh).length !== 65 || raw(p256dh)[0] !== 4 || raw(auth).length !== 16) return null;
    return { endpoint: s.endpoint, p256dh, auth };
  } catch { return null; }
}

const hkdf = (salt, key, info, length) => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, length));
export function encrypt(text, { p256dh, auth }, { salt = crypto.randomBytes(16), pair = null } = {}) {
  const mine = crypto.createECDH('prime256v1');
  if (pair) mine.setPrivateKey(pair); else mine.generateKeys();
  const theirs = raw(p256dh), pub = mine.getPublicKey();
  const ikm = hkdf(raw(auth), mine.computeSecret(theirs), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, pub]), 32);
  const key = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const c = crypto.createCipheriv('aes-128-gcm', key, nonce), size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([pub.length]), pub, c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
}
/** Says to the push service who is sending: this site, for the next twelve hours. */
function passFor(endpoint) {
  const pub = raw(config.pushPublic), key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: config.pushPrivate, x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } });
  const body = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: config.siteOrigins.find(o => o.startsWith('https://')) || 'https://sumit-labs.me' }))}`;
  return `vapid t=${body}.${b64(crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }))}, k=${config.pushPublic}`;
}
/** Sends one. 'gone' means that browser doesn't want any more: forget its address. */
export async function push(sub, data, { ttl = 1800 } = {}) {
  const knock = () => carefully(new URL(sub.endpoint).host, async () => {
    const r = await fetch(sub.endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000), body: encrypt(JSON.stringify(data), sub),
      headers: { authorization: passFor(sub.endpoint), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(ttl), urgency: 'high' },
    });
    r.body?.cancel().catch(() => {});
    if (r.status >= 500 || r.status === 429) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
    return r;
  }, { trouble: e => e.status !== 429 });
  try {
    const r = await knock().catch(async e => { // a hiccup: once more, a little later
      if (e.resting) throw e;
      await new Promise(done => setTimeout(done, AGAIN_MS + Math.random() * AGAIN_MS));
      return knock();
    });
    count(r.ok ? 'pushes_sent' : 'pushes_refused');
    return r.ok ? 'sent' : r.status === 404 || r.status === 410 ? 'gone' : 'failed';
  } catch { count('pushes_refused'); return 'failed'; }
}

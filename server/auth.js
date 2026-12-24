// Optional Google sign-in. Set GOOGLE_CLIENT_ID (and SESSION_SECRET) to turn it on.
// Without it everyone joins as a guest with a chosen name, exactly as before.
import crypto from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { config } from './config.js';
import * as store from './store.js';

export const { googleClientId } = config;

// What the server signs with. SESSION_SECRET when it's set. Otherwise a random one, kept in storage when there is
// any (so every server copy uses the same) and in a file next to the app, so sign-ins and room roles survive a
// restart. On hosts with neither it lasts until the restart.
export let secretLasts = true;
function findSecret() {
  if (config.sessionSecret) return config.sessionSecret;
  const file = config.secretFile;
  try { const s = readFileSync(file, 'utf8').trim(); if (s.length >= 32) return s; } catch { /* first start */ }
  const s = crypto.randomBytes(32).toString('hex');
  try { writeFileSync(file, s, { mode: 0o600 }); } catch { secretLasts = false; }
  return s;
}
let secret = findSecret();
/** One secret for every server copy, when storage is on and SESSION_SECRET isn't set. Call before letting people in. */
export async function shareSecret() {
  if (config.sessionSecret || !store.enabled) return;
  try { secret = await store.sharedSecret(secret); secretLasts = true; } catch { /* storage is out of reach: tried again when it's back */ }
}
const SESSION_DAYS = 30;

const b64u = buf => Buffer.from(buf).toString('base64url');
const sign = data => crypto.createHmac('sha256', secret).update(data).digest('base64url');

/** Verifies a Google ID token with Google and returns a signed Humtaal session. */
export async function signInWithGoogle(credential) {
  if (!googleClientId) throw new Error('Google sign-in isn’t set up on this server.');
  const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`, { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error('Google couldn’t confirm that sign-in. Try again.');
  const t = await r.json();
  const issuerOk = t.iss === 'accounts.google.com' || t.iss === 'https://accounts.google.com';
  if (t.aud !== googleClientId || !issuerOk || Number(t.exp) * 1000 < Date.now() || t.email_verified === 'false') {
    throw new Error('That sign-in isn’t valid for Humtaal.');
  }
  const profile = {
    sub: t.sub,
    name: String(t.given_name || t.name || 'Friend').slice(0, 24),
    photo: String(t.picture || '').startsWith('https://') ? t.picture : '',
    exp: Date.now() + SESSION_DAYS * 86400000,
  };
  const body = b64u(JSON.stringify(profile));
  return { session: `${body}.${sign(body)}`, profile };
}

/** Returns the profile inside a valid session token, or null. */
export function readSession(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = sign(body);
  if (!mac || mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}

/** A short seal for things people carry around in links. Only this server can make one that fits. */
export const seal = text => sign(`seal:${text}`).slice(0, 16);
export const sealFits = (mark, text) => { const fits = seal(text); return mark.length === fits.length && crypto.timingSafeEqual(Buffer.from(mark), Buffer.from(fits)); };

/** A note that only this server can write: what it says, for one kind of use, until its time is up. */
export const writeNote = (kind, says, ms) => { const body = b64u(JSON.stringify({ ...says, until: Date.now() + ms })); return `${body}.${sign(`${kind}:${body}`)}`; };
/** What a genuine note of this kind says, or null. */
export function readNote(kind, note) {
  if (typeof note !== 'string' || note.length > 2000) return null;
  const [body, mac] = note.split('.'), expected = sign(`${kind}:${body}`);
  if (!mac || mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  try { const says = JSON.parse(Buffer.from(body, 'base64url').toString()); return says.until > Date.now() ? says : null; } catch { return null; }
}

// ---------- room passes ----------
// Everyone in a room holds a signed note of who they are there. If the server restarts without storage,
// a room can be rebuilt from its people, and only a genuine pass brings back a host's role.
export const makePass = (code, clientId, role) => { const body = b64u(JSON.stringify([code, clientId, role])); return `${body}.${sign(`pass:${body}`)}`; };
/** The role in a genuine pass for this room and person, or null. */
export function readPass(pass, code, clientId) {
  if (typeof pass !== 'string' || pass.length > 600) return null;
  const [body, mac] = pass.split('.');
  const expected = sign(`pass:${body}`);
  if (!mac || mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  try { const [c, who, role] = JSON.parse(Buffer.from(body, 'base64url').toString()); return c === code && who === clientId ? role : null; } catch { return null; }
}

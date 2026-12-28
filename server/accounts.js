// Accounts: who someone is, proved by the token Supabase Auth gave their browser when they signed in.
// On when SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are set. Without them everyone joins as a guest with a chosen name.
//
// Tokens are checked here, with the project's public keys: no password and no secret ever reaches this server.
import crypto from 'node:crypto';
import { config } from './config.js';
import { log, count } from './log.js';

export const accountsOn = !!(config.supabaseUrl && config.supabaseKey);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// ---------- the project's public keys ----------
const FRESH_MS = 10 * 60000; // a key that's taken out of use stops working here within ten minutes
let keys = new Map(), at = 0, asking = null;
async function fetchKeys() {
  const r = await fetch(`${config.supabaseUrl}/auth/v1/.well-known/jwks.json`, { headers: { apikey: config.supabaseKey }, redirect: 'error', signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`keys: ${r.status}`);
  const list = (await r.json()).keys || [];
  keys = new Map(list.filter(k => ['ES256', 'RS256'].includes(k.alg)).map(k => [k.kid, { alg: k.alg, key: crypto.createPublicKey({ key: k, format: 'jwk' }) }]));
  at = Date.now();
}
async function keyFor(kid) {
  const age = Date.now() - at;
  if (age > FRESH_MS || (!keys.has(kid) && age > 10000)) {
    asking ||= fetchKeys().finally(() => { asking = null; });
    try { await asking; } catch (e) {
      if (!keys.size) throw e;       // nothing to check with: nobody can be let in
      log.warn('account_keys', { message: e.message }); // the ones we have still hold
    }
  }
  return keys.get(kid);
}

const read = part => JSON.parse(Buffer.from(part, 'base64url').toString());
/** The account in a genuine, unexpired token: { id, username, admin }. Null for anything else.
 *  Throws only when the keys can't be fetched, so a person can be told to try again rather than to sign in again. */
export async function accountOf(token) {
  if (!accountsOn || typeof token !== 'string' || token.length > 6000) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let head, says;
  try { head = read(parts[0]); says = read(parts[1]); } catch { return null; }
  if (!['ES256', 'RS256'].includes(head?.alg) || !says) return null;
  const known = await keyFor(head.kid);
  if (!known || known.alg !== head.alg) return null;
  const how = head.alg === 'ES256' ? { key: known.key, dsaEncoding: 'ieee-p1363' } : known.key;
  if (!crypto.verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), how, Buffer.from(parts[2], 'base64url'))) return null;
  const username = says.app_metadata?.username; // only our sign-up function can write app_metadata
  if (says.iss !== `${config.supabaseUrl}/auth/v1` || says.aud !== 'authenticated' || says.role !== 'authenticated') return null;
  if (!(says.exp * 1000 > Date.now()) || !UUID.test(says.sub || '') || typeof username !== 'string' || !username) return null;
  return { id: says.sub, username: username.slice(0, 20), admin: says.app_metadata.admin === true };
}

const DOWN = { ok: false, reason: 'accounts_down', error: 'Sign-in isn’t answering right now. Try again in a minute.' };
/** Knows people by their account from the moment they connect, and again when they sign in or out later. */
export function letIn(io) {
  if (!accountsOn) return;
  io.use(async (socket, next) => {
    try { socket.data.account = await accountOf(socket.handshake.auth?.token); } catch (e) { socket.data.account = null; log.warn('accounts_down', { message: e.message }); }
    next(); // people without an account may still look: previews and Live rooms work
  });
}
/** Someone signs in on a connection that's already open. */
export async function signIn(socket, token) {
  let account;
  try { account = await accountOf(token); } catch (e) { log.warn('accounts_down', { message: e.message }); return DOWN; }
  if (!account) return { ok: false, reason: 'sign_in', error: 'Sign in again.' };
  if (socket.data.room && socket.data.account?.id !== account.id) return { ok: false, reason: 'in_room', error: 'Leave the room first.' };
  socket.data.account = account;
  count('sign_ins');
  return { ok: true, user: account.username };
}
export const NEEDS_ACCOUNT = { ok: false, reason: 'sign_in', error: 'Sign in to join a room.' };

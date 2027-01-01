// Your account: signing up, in and out, keeping the session fresh, and asking the database for your own things.
// Passwords go straight to Supabase Auth over an encrypted connection. They're never kept here, and never sent to
// the live server: it only sees a short-lived token that says who you are.
// Sends: account:change (signed in or out, or your details changed), account:ended (the session is over: why)
import { emit } from './bus.js';
import { S } from './state.js';
import { configReady } from './config.js';
import { store } from '../utils/storage.js';

const KEY = 'jam:account', MAIL = 'users.sumit-labs.me';
const mail = username => `${String(username).trim().toLowerCase()}@${MAIL}`;

// ---------- where accounts live ----------
// Written into the page by the build. A server that runs from its own computer says it in /api/config instead.
const [metaUrl, metaKey] = (document.querySelector('meta[name="jam-accounts"]')?.content || '').split(' ');
let server = metaUrl && metaKey ? { url: metaUrl, key: metaKey } : store.json('jam:accounts', null);
/** Writes to the person who runs OneMeet, also without an account. */
export async function toOwner(words) {
  const { desk } = await configReady;
  if (!desk) return { ok: false, error: 'This can’t be sent from here.' };
  try {
    const r = await fetch(`${desk.url}/rest/v1/rpc/api`, { method: 'POST', headers: { apikey: desk.key, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'contact', args: { text: words.slice(0, 1900) } }) });
    return r.ok ? await r.json() : { ok: false }; // (sent is only what was really taken)
  } catch { return NO_ANSWER; }
}
/** Does this site have accounts at all? Without them everyone's a guest with a name. */
export const accountsOn = () => !!server;
export const accountsReady = metaUrl ? Promise.resolve() : configReady.then(c => {
  const was = server?.url;
  if ('accounts' in c) { server = c.accounts; store.set('jam:accounts', JSON.stringify(server)); }
  if (server?.url !== was || !server) { if (session && session.url !== server?.url) { session = null; S.account = null; } show(); }
  if (!server && store.get(KEY)) { store.del(KEY); store.del('jam:blocked'); emit('account:gone'); } // there are no accounts any more: name, library and settings stay
});

// ---------- the session ----------
let session = store.json(KEY, null); // { url, id, user, admin, access, refresh, until }
if (session && server && session.url !== server.url) session = null;
S.account = session && { id: session.id, user: session.user, admin: !!session.admin, blocked: store.json('jam:blocked', []), ready: false };
export const signedIn = () => !!S.account;
/** Someone who may join rooms: signed in, or on a site without accounts, or in a jam without internet. */
export const mayJoin = () => !server || signedIn() || S.offline;

const page = () => { document.body.dataset.account = !server ? 'none' : signedIn() ? 'in' : 'out'; };
function show() { page(); emit('account:change'); }
function keep(t) {
  const u = t.user || {};
  session = { url: server.url, id: u.id || session?.id, user: u.app_metadata?.username || session?.user, admin: u.app_metadata?.admin === true, access: t.access_token, refresh: t.refresh_token, until: Date.now() + (t.expires_in || 3600) * 1000 };
  store.set(KEY, JSON.stringify(session));
  if (S.account?.id !== session.id) S.account = { id: session.id, user: session.user, admin: session.admin, blocked: [], ready: false };
}
/** The session is over on this device. `why` is '' when you signed out yourself. */
function end(why = '') {
  if (!session) return;
  const { user } = session;
  session = null;
  S.account = null;
  store.del(KEY); store.del('jam:blocked');
  show();
  emit('account:ended', { why, user });
}
// Another tab signed in or out, or fetched a newer token.
window.addEventListener('storage', e => {
  if (e.key !== KEY) return;
  const next = store.json(KEY, null), other = next?.id !== session?.id;
  session = next;
  if (!other) return;
  S.account = next && { id: next.id, user: next.user, admin: !!next.admin, blocked: [], ready: false };
  show();
  if (next) loadMe(); else emit('account:ended', { why: '', user: '' });
});

// ---------- talking to Supabase ----------
const NO_ANSWER = { ok: false, offline: true, reason: 'offline', error: 'Can’t reach OneMeet. Check your connection and try again.' };
const RESTING = { ok: false, offline: true, reason: 'down', error: 'Sign-in isn’t answering right now. Try again in a few minutes.' };
async function send(path, { method = 'POST', body, token = '' } = {}) {
  let r;
  try {
    r = await fetch(server.url + path, { method, headers: { apikey: server.key, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout?.(20000) });
  } catch { return { status: 0, data: null }; }
  return { status: r.status, data: await r.json().catch(() => null), wait: Number(r.headers.get('retry-after')) || 0 };
}
const codeOf = r => r.data?.error_code || r.data?.code || r.data?.error || '';
const down = r => (r.status === 0 ? NO_ANSWER : RESTING);

let refreshing = null;
const alone = fn => (navigator.locks ? navigator.locks.request('jam-account', fn) : fn()); // one tab at a time: a token can be renewed only once
/** A token that's good for at least another minute. '' when signed out, or while there's no connection to renew it. */
export async function token() {
  if (!session) return '';
  if (session.until - Date.now() > 60000) return session.access;
  refreshing ||= alone(async () => {
    const newest = store.json(KEY, null); // another tab may have just done it
    if (newest?.id === session?.id && newest.until - Date.now() > 60000) { session = newest; return; }
    if (!session) return;
    const r = await send('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: (newest?.id === session.id && newest.refresh) || session.refresh } });
    if (r.status === 200) return keep(r.data);
    if (r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 408) end(codeOf(r) === 'user_banned' ? 'suspended' : 'expired');
  }).finally(() => { refreshing = null; });
  await refreshing;
  return session && session.until > Date.now() ? session.access : '';
}

/** Asks the database for something, as you. Always answers: { ok, … } or { ok: false, error }. */
export async function api(action, args = {}) {
  if (!server) return { ok: false, reason: 'no_accounts', error: 'Accounts aren’t set up here.' };
  const open = action === 'id.free';
  for (let again = 0; ; again++) {
    const t = open ? '' : await token();
    if (!open && !t) return session ? NO_ANSWER : { ok: false, reason: 'sign_in', error: 'Sign in first.' };
    const r = await send('/rest/v1/rpc/api', { body: { action, args }, token: t });
    if (r.status === 200 && r.data) {
      if (['sign_in', 'suspended'].includes(r.data.reason) && !open) end(r.data.reason === 'suspended' ? 'suspended' : 'gone');
      return r.data;
    }
    if (r.status === 401 && !again && session) { session.until = 0; continue; } // the clock on this device may be wrong
    if (r.status === 0 || r.status >= 500) return down(r);
    return { ok: false, error: 'Something went wrong. Try again.' };
  }
}

// ---------- signing up, in and out ----------
async function openSession(username, password) {
  for (let n = 0; ; n++) {
    const r = await send('/auth/v1/token?grant_type=password', { body: { email: mail(username), password } });
    if (r.status === 200) { keep(r.data); return { ok: true }; }
    const code = codeOf(r);
    // A whole class on one address may have to queue for a moment.
    if (r.status === 429 && n < 3) { await new Promise(done => setTimeout(done, Math.max(r.wait * 1000, 2500 * (n + 1)))); continue; }
    if (r.status === 429) return { ok: false, reason: 'slow_down', error: 'A lot of people are signing in from here. Wait a minute and try again.' };
    if (code === 'user_banned') return { ok: false, reason: 'suspended', error: 'This account is suspended. Ask the person who runs OneMeet.' };
    if (r.status >= 400 && r.status < 500) return { ok: false, reason: 'wrong', error: 'That user ID and password don’t belong together.' };
    return down(r);
  }
}
/** Your details as the database has them. */
export async function loadMe() {
  const r = await api('me');
  if (!r.ok || !session) return r;
  apply(r.me);
  return r;
}
function apply(me) {
  S.account = { ...S.account, ...me, ready: true };
  S.myName = me.name; S.myFace = me.face || S.myFace;
  store.set('jam:name', me.name); store.set('jam:face', me.face);
  store.set('jam:blocked', JSON.stringify(me.blocked));
  show();
  emit('me:change');
}
/** Leaves the page signed in, with your name and face. */
async function settle() { const r = await loadMe(); show(); emit('account:in'); return r; }

export async function signIn(username, password) {
  if (!/^[A-Za-z0-9._]{3,20}$/.test(String(username).trim())) return { ok: false, reason: 'wrong', error: 'That user ID and password don’t belong together.' };
  const r = await openSession(username, password);
  if (r.ok) await settle();
  return r;
}
const account = async body => { const r = await send('/functions/v1/account', { body }); return r.data && 'ok' in r.data ? r.data : down(r); };
/** Makes an account and signs in. Answers with the recovery code, shown once. */
export async function signUp({ username, password, ownerCode }) {
  const r = await account({ action: 'signup', username, password, ownerCode: ownerCode || undefined, name: S.myName || undefined, face: S.myFace || undefined, agree: true });
  if (!r.ok) return r;
  const into = await openSession(r.username, password);
  if (!into.ok) return { ...into, made: true, recovery: r.recovery };
  await settle();
  return r;
}
/** A new password, for someone who has their recovery code. Signs in, and answers with a new code. */
export async function recover({ username, code, password }) {
  const r = await account({ action: 'recover', username, code, password });
  if (!r.ok) return r;
  const into = await openSession(r.username, password);
  if (into.ok) await settle();
  return { ...into, recovery: r.recovery };
}
/** Types the password again, for the big steps. */
export const again = password => openSession(session.user, password);
export async function changePassword(old, next) {
  const same = await again(old);
  if (!same.ok) return same.reason === 'wrong' ? { ok: false, reason: 'wrong', error: 'That isn’t your password now.' } : same;
  const r = await send('/auth/v1/user', { method: 'PUT', body: { password: next }, token: await token() });
  if (r.status === 200) { signOutOthers(); return { ok: true }; }
  if (codeOf(r) === 'same_password') return { ok: false, error: 'That’s the password you already have.' };
  if (codeOf(r) === 'weak_password') return { ok: false, error: 'That password is too easy to guess. Pick another.' };
  return r.status >= 400 && r.status < 500 ? { ok: false, error: 'Couldn’t change your password. Try again.' } : down(r);
}
/** Ends every other session of yours: another phone, a computer at college. */
export async function signOutOthers() { const r = await send('/auth/v1/logout?scope=others', { token: await token() }); return { ok: r.status === 204 || r.status === 200 }; }
export async function signOut() {
  const t = await token();
  if (t) await send('/auth/v1/logout?scope=local', { token: t });
  end('');
}
/** After the account itself was deleted. */
export const forgetSession = () => end('');
/** Something about you changed: a name, a face, the people you block. */
export async function saveMe(changes) { const r = await api('me.save', changes); if (r.ok) apply(r.me); return r; }
export function setBlocked(list) { if (!S.account) return; S.account.blocked = list; store.set('jam:blocked', JSON.stringify(list)); emit('blocked:change'); }

page();
accountsReady.then(() => { if (signedIn()) loadMe(); });

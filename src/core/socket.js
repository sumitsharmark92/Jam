// The live connection. The page and the live server can be on different hosts (LIVE_URL at build time).
// Sends: live:waiting (the live server is taking a while), live:over. Listens: live:cancel
import { emit, on } from './bus.js';
import { toast } from '../ui/toast.js';
import { S } from './state.js';
import { accountsOn, token } from './account.js';

const LIVE = (document.querySelector('meta[name="jam-live-url"]')?.content || '').trim();
const net = window.io(LIVE || undefined, {
  path: '/api/socket-io', addTrailingSlash: false, transports: ['websocket'], reconnectionDelay: 400, reconnectionDelayMax: 4000,
  auth: say => { token().then(t => say(t ? { token: t } : {}), () => say({})); }, // who you are, proved again on every connection
});
// Everything in the app talks to this one object. Usually that's the live server. In a jam without internet it's a
// line to a friend's phone (features/offline), and nothing else has to know.
let line = null;
const heard = new Map(); // event -> who listens
const tell = (event, ...args) => { for (const f of [...(heard.get(event) || [])]) f(...args); };
const failing = (ms, args) => { // what socket.timeout(ms).emit() promises: an answer or an error, never silence
  const cb = args.at(-1);
  if (typeof cb !== 'function') return args;
  let done = false;
  const late = setTimeout(() => { if (!done) { done = true; cb(new Error('timeout')); } }, ms);
  return [...args.slice(0, -1), (...r) => { if (done) return; done = true; clearTimeout(late); cb(null, ...r); }];
};
export const socket = {
  get connected() { return line ? line.connected : net.connected; },
  get id() { return line ? line.id : net.id; },
  on(event, fn) {
    if (!heard.has(event)) { heard.set(event, []); net.on(event, (...a) => { if (!line) tell(event, ...a); }); }
    heard.get(event).push(fn);
    return socket;
  },
  off(event, fn) { heard.set(event, (heard.get(event) || []).filter(f => f !== fn && f.fn !== fn)); return socket; },
  once(event, fn) { const f = (...a) => { socket.off(event, f); fn(...a); }; f.fn = fn; return socket.on(event, f); },
  emit(event, ...args) { if (line) line.emit(event, args); else net.emit(event, ...args); return socket; },
  emitWithAck: (event, ...args) => new Promise(done => socket.emit(event, ...args, done)),
  timeout: ms => ({ emit(event, ...args) { if (line) line.emit(event, failing(ms, args)); else net.timeout(ms).emit(event, ...args); } }),
  volatile: { emit(event, ...args) { if (line) line.emit(event, args); else net.volatile.emit(event, ...args); } },
  connect() { if (!line) net.connect(); },
};
Object.defineProperty(socket, 'io', { get: () => net.io }); // only for the tests, which pull its plug
/** Switches to a friend's phone, or back to the live server with null. */
export function attachLine(next) {
  if (line && line !== next) { const old = line; line = null; old.close(); tell('disconnect', 'offline jam over'); }
  line = next;
  S.offline = !!line;
  if (line || net.connected) tell('connect');
}
/** News from a friend's phone comes in here. */
export const fromLine = (event, ...args) => tell(event, ...args);
/** The live server's address, or '' when it's the same as the page's. */
export const liveUrl = LIVE;
/** A free live server goes to sleep when nobody is listening. Opening the page already starts waking it. */
export const canSleep = !!LIVE;
if (LIVE) fetch(`${LIVE}/healthz`, { cache: 'no-store' }).catch(() => {});

let giveUp = () => {}, turn = 0;
on('live:cancel', () => giveUp('cancelled'));
/** Waits until the live server answers: true, or why not ('offline', 'cancelled'). A sleeping one needs up to a minute, and
 *  people go on browsing meanwhile. Whoever taps something else in that time means that, so the earlier wish is dropped. */
export async function live() {
  giveUp('cancelled');
  if (socket.connected) return true;
  if (navigator.onLine === false) return 'offline';
  const mine = ++turn, slow = setTimeout(() => emit('live:waiting'), 1500);
  let end;
  const answer = await new Promise(done => {
    const yes = () => done(true);
    socket.once('connect', yes);
    giveUp = why => { socket.off('connect', yes); done(why); };
    end = setTimeout(() => giveUp('offline'), canSleep ? 120000 : 12000);
  });
  clearTimeout(slow); clearTimeout(end);
  if (mine === turn) { giveUp = () => {}; emit('live:over', answer); }
  return answer;
}

/** Emit and wait for the server's answer (10 s at most). */
export const ask = (event, payload = {}) => new Promise(res => socket.timeout(10000).emit(event, payload,
  (err, r) => res(err ? { ok: false, offline: true, error: 'No answer from the server. Check your connection.' } : r)));
/** Show the server's error message, if there is one. */
export const reply = r => { if (r && !r.ok && r.error) toast(r.error); };

// ---------- who the live server thinks we are ----------
let known = null;   // the user ID it recognised, or null
let asks = null;    // does it know about accounts? null until it has said hello
socket.on('hello', h => { known = h.user ?? null; asks = !!h.accounts; });
socket.on('disconnect', () => { known = null; asks = null; });
/** Makes sure the live server knows our account before we enter a room. True, or its answer when it doesn't. */
export async function introduce({ again = false } = {}) {
  if (!accountsOn() || S.offline || !S.account) return true;
  if (asks === null) await new Promise(done => { socket.once('hello', done); setTimeout(done, 1500); });
  if (asks === false || (known === S.account.user && !again)) return true; // a live server without accounts (an older one, for a few minutes) lets everyone in
  const t = await token();
  if (!t) return { ok: false, reason: S.account ? 'accounts_down' : 'sign_in', error: S.account ? 'Sign-in isn’t answering right now. Try again in a minute.' : 'Sign in first.' };
  const r = await ask('account:in', { token: t });
  if (r?.ok) known = r.user;
  return r?.ok ? true : r;
}
on('account:in', () => { if (net.connected) introduce(); });
on('account:ended', () => { known = null; if (net.connected) net.emit('account:out', () => {}); });

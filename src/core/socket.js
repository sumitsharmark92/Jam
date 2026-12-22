// The live connection. The page and the live server can be on different hosts (LIVE_URL at build time).
// Sends: live:waiting (the live server is taking a while), live:over. Listens: live:cancel
import { emit, on } from './bus.js';
import { toast } from '../ui/toast.js';

const LIVE = (document.querySelector('meta[name="jam-live-url"]')?.content || '').trim();
export const socket = window.io(LIVE || undefined, {
  path: '/api/socket-io', addTrailingSlash: false, transports: ['websocket'], reconnectionDelay: 400, reconnectionDelayMax: 4000,
});
/** A free live server goes to sleep when nobody is listening. Opening the page already starts waking it. */
export const canSleep = !!LIVE;
if (LIVE) fetch(`${LIVE}/healthz`, { cache: 'no-store' }).catch(() => {});

let giveUp = () => {};
on('live:cancel', () => giveUp('cancelled'));
/** Waits until the live server answers: true, or why not ('offline', 'cancelled'). A sleeping one needs up to a minute. */
export async function live() {
  if (socket.connected) return true;
  if (navigator.onLine === false) return 'offline';
  const slow = setTimeout(() => emit('live:waiting'), 1500);
  let end;
  const answer = await new Promise(done => {
    const yes = () => done(true);
    socket.once('connect', yes);
    giveUp = why => { socket.off('connect', yes); done(why); };
    end = setTimeout(() => giveUp('offline'), canSleep ? 120000 : 12000);
  });
  clearTimeout(slow); clearTimeout(end);
  giveUp = () => {};
  emit('live:over');
  return answer;
}

/** Emit and wait for the server's answer (10 s at most). */
export const ask = (event, payload = {}) => new Promise(res => socket.timeout(10000).emit(event, payload,
  (err, r) => res(err ? { ok: false, offline: true, error: 'No answer from the server. Check your connection.' } : r)));
/** Show the server's error message, if there is one. */
export const reply = r => { if (r && !r.ok && r.error) toast(r.error); };

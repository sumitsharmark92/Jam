// Shared by the realtime and load tests: start a real server, connect real clients.
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import { unpack } from '../shared/parcel.js';

export const wait = ms => new Promise(r => setTimeout(r, ms));
export async function until(fn, { timeout = 8000, what = 'condition' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${typeof what === 'function' ? what() : what}`);
    await wait(25);
  }
}
export async function startServer(port, env = {}) {
  const child = spawn(process.execPath, ['jamroom-server.js'], {
    env: { ...process.env, REDIS_URL: '', KV_URL: '', YOUTUBE_API_KEY: '', LOG_LEVEL: 'error', JAM_LIMIT_SCALE: '50', JAM_DROP_MS: '400', ...env, PORT: String(port) }, stdio: ['ignore', 'inherit', 'inherit'],
  });
  process.on('exit', () => child.kill('SIGKILL')); // never leave a server behind
  const base = `http://localhost:${port}`;
  await until(async () => { try { return (await fetch(`${base}/healthz`)).ok; } catch { return false; } }, { what: 'the server to start' });
  return { base, child, stop: () => new Promise(r => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill('SIGTERM'); }) };
}

/** A person: connects, keeps the room's state up to date the way the browser does. `packed: false` is an app from before parcels. */
export function person(base, name, clientId = `id-${name}-${Math.random().toString(36).slice(2)}`, { packed = true, ...options } = {}) {
  const socket = io(base, { path: '/api/socket-io', addTrailingSlash: false, transports: ['websocket'], reconnection: false, forceNew: true, ...options });
  const me = { socket, name, clientId, room: null, chat: [], revs: {}, states: 0, known: new Map(), missed: 0 };
  const merge = s => {
    me.states++;
    me.room = me.room || {};
    me.room.code = s.code;
    const { slices, whole } = unpack(s, me.known);
    for (const [k, v] of Object.entries(slices)) if (s.rev >= (me.revs[k] || 0)) { me.revs[k] = s.rev; Object.assign(me.room, v); }
    if (!whole) { me.missed++; me.ask('room:state').then(r => r.ok && merge(r.state)); }
  };
  let early = null; // what arrives while they're still on their way in
  socket.on('state', s => { if (early) early.push(['state', s]); else if (me.room) merge(s); });
  socket.on('room:sync', ({ state, messages, unsaid }) => { if (!me.room) return; merge(state); me.chat = me.chat.filter(m => !unsaid.includes(m.id)); for (const m of messages) if (!me.chat.some(x => x.id === m.id)) me.chat.push(m); });
  socket.on('chat', m => { if (early) early.push(['chat', m]); else me.chat.push(m); });
  socket.on('chat:removed', ({ id }) => { me.chat = me.chat.filter(m => m.id !== id); });
  me.ask = async (event, payload = {}) => { try { return await socket.timeout(8000).emitWithAck(event, payload); } catch { return { ok: false, error: 'timeout' }; } };
  me.enter = r => { if (r.ok) { me.pid = r.pid; me.pass = r.pass; me.revs = {}; me.room = {}; merge(r.state); me.chat = [...r.messages]; } return r; };
  const mine = { name, clientId, ...(packed ? { packed: 1 } : {}) };
  const goIn = async (event, payload) => {
    early = [];
    const r = me.enter(await me.ask(event, { ...mine, ...payload })), list = early;
    early = null;
    if (r.ok) for (const [what, x] of list) { if (what === 'state') merge(x); else if (!me.chat.some(m => m.id && m.id === x.id)) me.chat.push(x); }
    return r;
  };
  me.create = (opts = {}) => goIn('room:create', opts);
  me.join = (code, opts = {}) => goIn('room:join', { code, ...opts });
  me.sees = (fn, what, timeout) => until(() => me.room && fn(me.room), { what: `${name}: ${what}`, timeout });
  me.close = () => socket.close();
  return me;
}

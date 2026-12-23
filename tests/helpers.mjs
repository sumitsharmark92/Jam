// Shared by the realtime and load tests: start a real server, connect real clients.
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';

export const wait = ms => new Promise(r => setTimeout(r, ms));
export async function until(fn, { timeout = 8000, what = 'condition' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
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

/** A person: connects, keeps the room's state up to date the way the browser does. */
export function person(base, name, clientId = `id-${name}-${Math.random().toString(36).slice(2)}`, options = {}) {
  const socket = io(base, { path: '/api/socket-io', addTrailingSlash: false, transports: ['websocket'], reconnection: false, forceNew: true, ...options });
  const me = { socket, name, clientId, room: null, chat: [], revs: {}, states: 0 };
  const merge = s => {
    me.states++;
    me.room = me.room || {};
    me.room.code = s.code;
    for (const [k, v] of Object.entries(s.slices)) if (s.rev >= (me.revs[k] || 0)) { me.revs[k] = s.rev; Object.assign(me.room, v); }
  };
  socket.on('state', s => me.room && merge(s));
  socket.on('room:sync', ({ state, messages }) => { if (!me.room) return; merge(state); for (const m of messages) if (!me.chat.some(x => x.id === m.id)) me.chat.push(m); });
  socket.on('chat', m => me.chat.push(m));
  me.ask = async (event, payload = {}) => { try { return await socket.timeout(8000).emitWithAck(event, payload); } catch { return { ok: false, error: 'timeout' }; } };
  me.enter = r => { if (r.ok) { me.pid = r.pid; me.pass = r.pass; me.revs = {}; me.room = {}; merge(r.state); me.chat = [...r.messages]; } return r; };
  me.create = async (opts = {}) => me.enter(await me.ask('room:create', { name, clientId, ...opts }));
  me.join = async (code, opts = {}) => me.enter(await me.ask('room:join', { code, name, clientId, ...opts }));
  me.sees = (fn, what, timeout) => until(() => me.room && fn(me.room), { what: `${name}: ${what}`, timeout });
  me.close = () => socket.close();
  return me;
}

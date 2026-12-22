// Things people share live: screens, voice, and songs from their own device.
// The server only introduces browsers to each other (and only inside one room); the media goes directly between them.
import { bucket, mayRelay } from '../limits.js';
import { count } from '../log.js';
import * as store from '../store.js';
import { net, allUsers, exclusive, touch } from './model.js';
import { broadcast, systemMsg } from './state.js';

const MAX_VOICE = 8;
const FILE_ID = /^[a-f0-9]{32}$/;

export function register(on, socket, { room, me }) {
  const frameWait = bucket(16, 12);
  const signalWait = bucket(240, 80);  // WebRTC setup sends bursts of network candidates
  const chunkWait = bucket(60, 45);    // backup file route: about 2.8 MB a second at most

  // ----- screen share: anyone, one at a time -----
  on('screen:start', async (r, p, reply, user) => {
    const mode = p.mode === 'frames' ? 'frames' : 'webrtc';
    if (r.sharerId && r.sharerId !== socket.id && (await allUsers(r)).some(u => u.id === r.sharerId)) return reply({ ok: false, error: 'Someone else is already sharing.' });
    r.sharerId = socket.id;
    r.shareMode = mode;
    touch(r);
    net.io.to(r.code).emit('screen:started', { sharerId: socket.id, name: user.name, mode });
    systemMsg(r, `${user.name} started sharing their screen`);
    broadcast(r, 'screen', 'meta');
    reply({ ok: true });
  });
  socket.on('screen:stop', () => {
    const r = room();
    if (!r) return;
    exclusive(r, () => {
      if (r.sharerId !== socket.id) return;
      r.sharerId = null;
      r.shareMode = null;
      touch(r);
      net.io.to(r.code).emit('screen:stopped', { sharerId: socket.id });
      broadcast(r, 'screen', 'meta');
    }).catch(() => {});
  });
  // Phone screen frames from the Android app. Volatile: slow viewers skip frames instead of falling behind.
  socket.on('screen:frame', (p = {}) => {
    const r = room();
    if (!r || r.sharerId !== socket.id || r.shareMode !== 'frames') return;
    if (typeof p?.d !== 'string' || p.d.length > 600000 || frameWait() || !mayRelay(p.d.length * (r.users.size - 1))) return;
    socket.volatile.to(r.code).emit('screen:frame', { d: p.d });
  });

  // ----- introductions between two browsers in the same room (screen, voice and files) -----
  socket.on('rtc:signal', async (p = {}) => {
    const r = room();
    if (!r || typeof p?.to !== 'string' || p.to === socket.id || signalWait()) return;
    if (!r.users.has(p.to) && !(await allUsers(r)).some(u => u.id === p.to)) return;
    net.io.to(p.to).emit('rtc:signal', { from: socket.id, data: p.data });
  });

  // ----- voice -----
  on('voice:join', async (r, p, reply, user) => {
    if (r.muted.includes(user.clientId)) return reply({ ok: false, error: 'The host muted you in this room.' });
    const present = new Set((await allUsers(r)).map(u => u.id));
    r.voice = r.voice.filter(id => present.has(id));
    if (!r.voice.includes(socket.id)) {
      if (r.voice.length >= MAX_VOICE) return reply({ ok: false, error: `Voice is full (${MAX_VOICE} people).` });
      r.voice.push(socket.id);
    }
    touch(r); broadcast(r, 'voice', 'meta');
    reply({ ok: true, peers: r.voice.filter(id => id !== socket.id) });
  });
  socket.on('voice:leave', () => {
    const r = room();
    if (!r) return;
    exclusive(r, () => {
      if (!r.voice.includes(socket.id)) return;
      r.voice = r.voice.filter(id => id !== socket.id);
      touch(r); broadcast(r, 'voice', 'meta');
    }).catch(() => {});
  });

  // ----- songs from people's own devices -----
  // Who has which file is part of presence. Everyone who has finished downloading a song can pass it on.
  socket.on('file:have', (p = {}) => {
    const r = room(), user = me();
    const ids = (Array.isArray(p?.ids) ? p.ids : []).filter(x => FILE_ID.test(x)).slice(0, 60);
    if (!r || !user || !ids.length) return;
    user.files = [...new Set([...(user.files || []), ...ids])].slice(-80);
    store.setPresence(r.code, user).catch(() => {});
  });
  on('file:find', async (r, p, reply, user) => {
    if (!FILE_ID.test(p.id || '')) return reply({ ok: false });
    const has = (await allUsers(r)).filter(u => u.id !== socket.id && u.files?.includes(p.id));
    // Spread the load: start with a random person who has it, the original owner included.
    const from = has.map(u => u.id).sort(() => Math.random() - 0.5).slice(0, 4);
    reply({ ok: true, from, mine: !!user.files?.includes(p.id) });
  });
  // Backup route when two networks can't connect directly: small pieces through the server, never stored.
  const relay = (event, check) => socket.on(event, async (p = {}) => {
    const r = room();
    if (!r || typeof p?.to !== 'string' || p.to === socket.id || !FILE_ID.test(p.id || '') || !check(p)) return;
    if (!r.users.has(p.to) && !(await allUsers(r)).some(u => u.id === p.to)) return;
    net.io.to(p.to).emit(event, { ...p, to: undefined, from: socket.id });
  });
  relay('file:pull', p => {
    if (!Number.isInteger(p.seq) || p.seq < 0 || p.seq >= 5000 || signalWait()) return false;
    if (mayRelay(0) && mayRelay(1)) return true;
    count('relay_refused');
    socket.emit('file:refused', { id: p.id, from: p.to }); // today's traffic is used up: don't leave them waiting
    return false;
  });
  relay('file:chunk', p => {
    if (!Number.isInteger(p.seq) || !Buffer.isBuffer(p.data) || p.data.length > 65536 || chunkWait()) return false;
    if (mayRelay(p.data.length)) return true;
    net.io.to(p.to).emit('file:refused', { id: p.id, from: socket.id });
    return false;
  });
}

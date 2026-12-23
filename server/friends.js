// Friends: two people who said yes to each other in a room. Each friendship is a random key that only their two
// browsers keep. Nothing about it is stored here: while both are online, the server passes along what they choose to show.
import crypto from 'node:crypto';
import { bucket } from './limits.js';
import { count } from './log.js';
import { clean, decent, httpsUrl } from './text.js';
import { net, allUsers } from './rooms/model.js';
import { cleanFace } from './rooms/lifecycle.js';

const KEY = /^[a-f0-9]{32}$/, CODE = /^[A-Z2-9]{6}$/;
const MAX_FRIENDS = 200;
/** What a friendship is called on the server. The key itself can't be worked out from it. */
const idOf = key => crypto.createHash('sha256').update(`friend:${key}`).digest('hex').slice(0, 24);
const at = id => `friend:${id}`;

function cleanState(s) {
  if (!s || typeof s !== 'object') return null;
  const open = ['join', 'ask'].includes(s.open) ? s.open : '', title = clean(s.song?.title, 120);
  return {
    room: decent(s.room, 40), people: Math.max(0, Math.min(999, Math.round(Number(s.people)) || 0)), playing: !!s.playing, open,
    song: title ? { title, author: clean(s.song.author, 80), art: httpsUrl(s.song.art) } : null, code: open === 'join' && CODE.test(s.code || '') ? s.code : '',
  };
}

export function register(on, socket, { ack }) {
  const sayWait = bucket(30, 2), noteWait = bucket(8, 0.2), offerWait = bucket(6, 0.1);
  let me = { name: '', face: '' };
  const mine = () => [...socket.rooms].filter(r => r.startsWith('friend:')).map(r => r.slice(7));
  const tell = (ids, event, data) => { for (const f of ids) socket.to(at(f)).emit(event, { f, from: socket.id, ...me, ...data }); };

  // "I'm here": joins this browser to its friendships. The friends who are online answer with what they're doing.
  socket.on('friends:hello', (p, cb) => {
    if (!p || typeof p !== 'object') return ack(cb)({ ok: false });
    const keys = [...new Set(Array.isArray(p.keys) ? p.keys.filter(k => KEY.test(k)) : [])].slice(0, MAX_FRIENDS);
    if (sayWait()) return ack(cb)({ ok: false });
    me = { name: decent(p.name, 24), face: cleanFace(p.face) };
    const ids = keys.map(idOf);
    for (const f of mine()) if (!ids.includes(f)) { socket.to(at(f)).emit('friends:gone', { f, from: socket.id }); socket.leave(at(f)); }
    socket.join(ids.map(at));
    const state = cleanState(p.state);
    tell(ids, 'friends:here', { state, hello: true });
    ack(cb)({ ok: true, ids });
  });
  // What I'm doing now: to everyone, or to one friend who just arrived. No state means "don't show me".
  socket.on('friends:say', (p = {}) => {
    if (sayWait()) return;
    const ids = p?.f ? mine().filter(f => f === p.f) : mine();
    if (p?.name !== undefined) me = { name: decent(p.name, 24), face: cleanFace(p.face) };
    tell(ids, 'friends:here', { state: cleanState(p?.state) });
  });
  // Between two friends: may I join, let's jam, come over, yes, not now, goodbye.
  socket.on('friends:note', (p = {}, cb) => {
    const kind = ['ask', 'jam', 'invite', 'yes', 'no', 'bye'].includes(p?.kind) ? p.kind : '';
    if (!kind || !socket.rooms.has(at(p.f))) return ack(cb)({ ok: false });
    if (noteWait()) return ack(cb)({ ok: false, error: 'Give them a moment to answer.' });
    tell([p.f], 'friends:note', { kind, to: decent(p.to, 40), code: CODE.test(p.code || '') ? p.code : '', room: decent(p.room, 40) });
    ack(cb)({ ok: true });
  });
  socket.on('disconnecting', () => tell(mine(), 'friends:gone', {}));

  // Becoming friends happens inside a room, between people who are both there.
  const between = async (r, id) => id !== socket.id && (await allUsers(r)).find(u => u.id === id);
  const card = (user, key) => ({ from: socket.id, pid: user.pid, name: user.name, face: user.face || '', key });
  on('friend:offer', async (r, p, reply, user) => {
    const to = await between(r, p.id);
    if (!to || !KEY.test(p.key || '')) return reply({ ok: false, error: 'That person has left.' });
    if (to.pid === user.pid) return reply({ ok: false, error: 'That’s you, on another device.' });
    if (offerWait()) return reply({ ok: false, error: 'That’s a lot of new friends. Wait a moment.' });
    net.io.to(to.id).emit('friend:offer', card(user, p.key));
    reply({ ok: true });
  });
  on('friend:accept', async (r, p, reply, user) => {
    const to = await between(r, p.id);
    if (!to || !KEY.test(p.key || '')) return reply({ ok: false, error: 'That person has left.' });
    net.io.to(to.id).emit('friend:accepted', card(user, p.key));
    count('friendships');
    reply({ ok: true });
  });
}

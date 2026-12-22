// Loud mode: phones lying around one room play as a single big speaker.
// The server keeps the list of phones (their order is their place in the circle) and introduces the tuning:
// each phone chirps in turn, one phone listens, and tells the others how many milliseconds to shift.
import crypto from 'node:crypto';
import { canControl, net, touch } from './model.js';
import { broadcast, systemMsg } from './state.js';

const MAX_PHONES = 24;
const EFFECTS = ['together', 'circle', 'sides'];
export const SLOT_MS = 640;         // one phone's turn to chirp
const PASSES = 2;                   // everyone chirps twice, so a slammed door doesn't spoil it
const TUNE_LEAD_MS = 2600;          // time to fade the music out and open the microphone

/** What browsers see. Phones that have left don't count. */
export function publicLoud(room, users) {
  if (!room.loud) return null;
  const here = new Map(users.map(u => [u.id, u]));
  return { effect: room.loud.effect, phones: room.loud.phones.filter(id => here.has(id)).map(id => ({ id, pid: here.get(id).pid, name: here.get(id).name, face: here.get(id).face || '' })) };
}
/** Someone's phone is gone (or came back under a new connection). */
export function swapPhone(room, from, to = null) {
  if (!room.loud?.phones.includes(from)) return;
  room.loud.phones = to ? room.loud.phones.map(id => (id === from ? to : id)) : room.loud.phones.filter(id => id !== from);
  if (!room.loud.phones.length) room.loud = null;
}

export function register(on, socket) {
  on('loud:join', async (r, p, reply, user) => {
    if (!r.loud) {
      if (!canControl(r, user.clientId)) return reply({ ok: false, error: 'Ask the host to turn on loud mode first.' });
      r.loud = { effect: 'together', phones: [], tune: null };
      systemMsg(r, `${user.name} is turning the phones here into one big speaker`);
    }
    if (!r.loud.phones.includes(socket.id)) {
      if (r.loud.phones.length >= MAX_PHONES) return reply({ ok: false, error: `That’s ${MAX_PHONES} phones already. It can’t get louder than this.` });
      r.loud.phones.push(socket.id);
    }
    touch(r); broadcast(r, 'loud', 'loud');
    reply({ ok: true });
  });
  on('loud:leave', async (r, p, reply) => {
    swapPhone(r, socket.id);
    touch(r); broadcast(r, 'loud', 'loud');
    reply({ ok: true });
  });
  // Hosts: another effect, another order, or everything back to normal.
  on('loud:set', async (r, p, reply) => {
    if (!r.loud) return reply({ ok: false });
    if (p.off) r.loud = null;
    else {
      if (EFFECTS.includes(p.effect)) r.loud.effect = p.effect;
      const from = r.loud.phones.indexOf(p.id), to = Math.round(Number(p.to));
      if (from >= 0 && to >= 0 && to < r.loud.phones.length) r.loud.phones.splice(to, 0, ...r.loud.phones.splice(from, 1));
    }
    touch(r); broadcast(r, 'loud', 'loud');
    reply({ ok: true });
  }, { control: true });

  // ---------- lining the phones up by ear ----------
  on('loud:tune', async (r, p, reply) => {
    if (!r.loud?.phones.includes(socket.id)) return reply({ ok: false });
    if (r.loud.phones.length < 2) return reply({ ok: false, error: 'Add a second phone first.' });
    const now = Date.now(), order = [...r.loud.phones];
    if (r.loud.tune && r.loud.tune.ends > now) return reply({ ok: false, error: 'Someone is already lining them up.' });
    const tune = { id: crypto.randomUUID(), listener: socket.id, at: now + TUNE_LEAD_MS, slot: SLOT_MS, passes: PASSES, order };
    r.loud.tune = { id: tune.id, listener: socket.id, order, ends: tune.at + order.length * PASSES * SLOT_MS + 4000 };
    touch(r);
    net.io.to(r.code).emit('loud:tune', tune);
    reply({ ok: true, tune });
  });
  // The listener's result: how much earlier (+) or later (-) each phone has to play, in ms.
  on('loud:trims', async (r, p, reply, user) => {
    const t = r.loud?.tune;
    if (!t || t.id !== p.id || t.listener !== socket.id) return reply({ ok: false });
    r.loud.tune = null;
    const trims = p.trims && typeof p.trims === 'object' ? p.trims : {}, heard = [];
    for (const id of t.order) {
      const ms = Number(trims[id]);
      if (!Number.isFinite(ms) || Math.abs(ms) > 600) continue;
      heard.push(id);
      net.io.to(id).emit('loud:trim', { ms: Math.round(ms * 10) / 10 });
    }
    touch(r);
    net.io.to(r.code).emit('loud:tuned', { by: user.name, heard, order: t.order, apart: Math.max(0, Math.min(2000, Number(p.apart) || 0)) });
    reply({ ok: true });
  });
}

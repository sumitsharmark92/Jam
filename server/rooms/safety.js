// Keeping rooms decent: reports to the admin, people the room's owner has blocked, and accounts that were closed.
import * as store from '../store.js';
import { bucket } from '../limits.js';
import { savingOn, report } from '../saving.js';
import { net, rooms, allUsers, exclusive, getRoom, touch } from './model.js';
import { removeMessage } from './chat.js';
import { clean, cleanLines, publicId } from '../text.js';
import { answering, endRoom, leaveRoom } from './lifecycle.js';

const KINDS = ['message', 'person', 'room'];
const REASONS = ['spam', 'rude', 'hate', 'sexual', 'child', 'violence', 'other'];

export function register(on, socket, ctx) {
  const { room, me } = ctx, wait = bucket(6, 1 / 20);

  // The report carries the message as this server knows it, so nobody can make one up. The admin sees it with the few before it.
  on('report', async (r, p, reply, user) => {
    if (!savingOn || !user.account) return reply({ ok: false, error: 'Reports aren’t set up on this server.' });
    if (!KINDS.includes(p.kind)) return reply({ ok: false });
    const msg = p.kind === 'message' ? r.messages.find(m => m.id === p.id && !m.system) : null;
    if (p.kind === 'message' && !msg) return reply({ ok: false, error: 'That message is gone.' });
    const users = await allUsers(r);
    const person = msg || (p.kind === 'person' ? users.find(u => u.id === p.id) : users.find(u => u.clientId === r.ownerClientId));
    if (p.kind === 'person' && !person) return reply({ ok: false, error: 'That person has left.' });
    if (wait()) return reply({ ok: false, error: 'You’ve sent a few reports. Wait a minute before the next one.' });
    const said = msg ? r.messages.filter(m => !m.system && m.ts <= msg.ts && m !== msg).slice(-5) : p.kind === 'person' ? r.messages.filter(m => m.pid === person.pid).slice(-5) : r.messages.filter(m => !m.system).slice(-10);
    report(r, {
      by: user.account, kind: p.kind, about: person?.user || '', room: r.uid, reason: REASONS.includes(p.reason) ? p.reason : 'other', note: cleanLines(p.note, 500),
      ...(msg ? { message_id: msg.id, message: msg.text } : {}), context: said.map(m => ({ user: m.user || m.name, text: m.text, at: m.ts })),
    });
    reply({ ok: true });
  });

  // The admin can close any room, without having to go in. Whether they really are the admin is in their signed token.
  answering(socket, ctx)('admin:close', async (p, reply) => {
    if (!socket.data.account?.admin) return reply({ ok: false, error: 'Only the admin can do that.' });
    const r = await getRoom(clean(p.code, 6).toUpperCase());
    if (!r) return reply({ ok: false, reason: 'gone', error: 'That room has already ended.' });
    await exclusive(r, () => endRoom(r, 'Humtaal’s admin'));
    reply({ ok: true });
  });

  // People you've blocked can't come into rooms you started. Your browser tells us who they are when it connects.
  socket.on('me:blocks', async list => {
    if (!socket.data.account || !Array.isArray(list)) return;
    socket.data.blocks = list.filter(x => typeof x === 'string').slice(0, 500).map(x => x.slice(0, 20).toLowerCase());
    const r = room(), user = me();
    if (r && user && user.clientId === r.ownerClientId) await exclusive(r, () => { r.blocked = socket.data.blocks; touch(r); });
  });
}

/** The database says these accounts are suspended or deleted: whoever is still using them has to go. */
export async function closed(ids) {
  for (const socket of [...net.io.sockets.sockets.values()]) {
    if (!ids.has(socket.data.account?.id)) continue;
    socket.data.account = null;
    socket.emit('account:closed');
    await leaveRoom(socket);
  }
}
/** Accounts that were deleted: whatever they wrote leaves the rooms that are still open, also the ones that are opened later. */
const left = new Set(); // their public ids
export async function gone(ids) {
  const fresh = [...ids].map(id => publicId(`a:${id}`)).filter(pid => !left.has(pid));
  if (!fresh.length) return;
  for (const pid of fresh) left.add(pid);
  for (const id of ids) { store.setPush(`a:${id}`, null).catch(() => {}); store.dropMet(`a:${id}`).catch(() => {}); } // no calls to them, or by them
  for (const r of rooms.values()) if (r.messages.some(m => left.has(m.pid))) await exclusive(r, () => tidy(r));
}
/** Takes out what was deleted while this room was asleep: messages, and everything by people whose account is gone. */
export function tidy(r) { if (left.size || done.size) for (const m of r.messages.filter(x => left.has(x.pid) || done.has(x.id))) removeMessage(r, m); }

/** These messages were deleted by whoever wrote them or by the admin: they leave the rooms that are open, and those that are opened later. */
const done = new Set();
export async function removed(ids) {
  const fresh = [...ids].filter(id => !done.has(id));
  if (!fresh.length) return;
  for (const id of fresh) done.add(id);
  while (done.size > 50000) done.delete(done.values().next().value);
  for (const r of rooms.values()) if (r.messages.some(m => done.has(m.id))) await exclusive(r, () => tidy(r));
}

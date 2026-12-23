// Saving what happens in rooms: who was there, what was said and which songs played. This server collects it and hands
// it to the database every few seconds, so a slow or sleeping database never holds up a room. Off without accounts.
//
// Voice, screens, files from people's own phones, and jams without internet are never saved.
import crypto from 'node:crypto';
import { config } from './config.js';
import { log, count, gauge } from './log.js';
import { moment } from './rooms/model.js';

export const savingOn = !!(config.supabaseUrl && config.supabaseKey && config.recordKey);
const EVERY_MS = config.saveMs, BEAT_MS = 60000;
const MOST = 5000; // messages and songs kept waiting while the database is out of reach
const waiting = new Map(); // a room's lasting id -> what happened there since the last save
let reports = [], timer = null, busy = null, trouble = 0, lastSaved = 0, started = false;
let heard; // how far the database has told this server what was deleted
const accounts = new Map(); // public id -> account id, to say who added a song after they've left
const hooks = { rooms: () => [], closed: () => {}, removed: () => {}, gone: () => {} };
/** Tells this file where the rooms are, and what to do when accounts are closed or deleted, or a message is deleted. */
export function startSaving(h) {
  Object.assign(hooks, h);
  if (!savingOn) return;
  timer = setTimeout(save, 2000); // the first call asks what was deleted while this server was off
  setInterval(() => { for (const r of hooks.rooms()) if (r.users.size) changes(r); }, BEAT_MS).unref?.(); // who's still here
}
gauge('unsaved_rooms', () => waiting.size);

const fresh = room => ({ room, entered: [], left: [], messages: [], plays: [], removed: [], reactions: {}, ended: null });
function changes(room) {
  let c = waiting.get(room.uid);
  if (!c) waiting.set(room.uid, c = fresh(room));
  c.room = room;
  timer ||= setTimeout(save, trouble ? Math.min(300000, EVERY_MS * 2 ** trouble) : EVERY_MS);
  return c;
}
const ifOn = fn => (room, ...rest) => { if (savingOn && room.uid) fn(room, ...rest); };

export const entered = ifOn((room, user) => {
  if (!user.account) return;
  accounts.delete(user.pid);
  accounts.set(user.pid, user.account);
  if (accounts.size > 10000) accounts.delete(accounts.keys().next().value);
  const now = Date.now();
  changes(room).entered.push({ u: user.account, since: Math.min(now, room.messages[0]?.ts ?? now), at: now }); // they were shown the messages from before
});
/** `at`: the room's moment when they left. What's said from then on isn't theirs to read. */
export const left = ifOn((room, user, at) => { if (user.account) changes(room).left.push({ u: user.account, at }); });
export const said = ifOn((room, msg, user) => {
  if (user.account) changes(room).messages.push({ id: msg.id, u: user.account, at: msg.ts, text: msg.text, ...(msg.replyTo ? { re: msg.replyTo.id } : {}), ...(msg.pin ? { pin: msg.pin } : {}) });
});
export const reacted = ifOn((room, msg) => { if (msg.user) changes(room).reactions[msg.id] = Object.fromEntries(Object.entries(msg.reactions).map(([e, who]) => [e, who.length])); });
export const unsaid = ifOn((room, id) => {
  const c = changes(room);
  c.messages = c.messages.filter(m => m.id !== id);
  delete c.reactions[id];
  c.removed.push(id);
});
export const played = ifOn((room, item) => {
  if (item.hidden || item.src === 'game') return;
  const art = String(item.art || ''), url = String(item.page || item.url || '');
  changes(room).plays.push({
    id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`, u: accounts.get(item.byPid) || null, at: moment(room),
    song: { src: item.src, ref: String(item.ref || '').slice(0, 1000), type: item.type, title: item.title, author: item.author || '', duration: Math.round(item.duration || 0), art: art.startsWith('https:') ? art.slice(0, 600) : '', ...(item.live ? { live: true } : {}), ...(url.startsWith('https:') && !['file', 'copy'].includes(item.src) ? { url: url.slice(0, 1000) } : {}) },
  });
});
export const ended = ifOn(room => { changes(room).ended = Date.now(); });
export const report = ifOn((room, r) => { changes(room); reports.push({ ref: crypto.randomUUID(), ...r }); count('reports'); if (!busy) { clearTimeout(timer); timer = setTimeout(save, 500); } });

const roomPart = ({ room, ...happened }) => ({
  id: room.uid, code: room.code, name: room.name, owner: /^a:/.test(room.ownerClientId || '') ? room.ownerClientId.slice(2) : null, public: !!room.settings.public, created: room.createdAt, at: Math.max(Date.now(), room.clock),
  here: [...new Set([...room.users.values()].map(u => u.account).filter(Boolean))],
  ...Object.fromEntries(Object.entries(happened).filter(([, v]) => (v && typeof v === 'object' ? Object.keys(v).length : v))),
});
/** Puts what couldn't be saved back in front of what happened since. Saving the same thing twice is harmless. */
function putBack(old, oldReports) {
  let kept = 0;
  for (const c of old) {
    const now = waiting.get(c.room.uid) || fresh(c.room);
    for (const k of ['entered', 'left', 'messages', 'plays', 'removed']) now[k] = [...c[k], ...now[k]];
    now.reactions = { ...c.reactions, ...now.reactions };
    now.ended ||= c.ended;
    waiting.set(c.room.uid, now);
  }
  for (const c of [...waiting.values()].reverse()) for (const k of ['messages', 'plays', 'entered', 'left']) {
    const room = Math.max(0, MOST - kept);
    if (c[k].length > room) { count('unsaved_lost', c[k].length - room); c[k] = room ? c[k].slice(-room) : []; }
    kept += c[k].length;
  }
  reports = [...oldReports, ...reports].slice(-200);
}
async function send(batch, ms) {
  const r = await fetch(`${config.supabaseUrl}/rest/v1/rpc/record`, { method: 'POST', headers: { apikey: config.supabaseKey, 'content-type': 'application/json' }, body: JSON.stringify({ key: config.recordKey, batch }), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text().catch(() => '')).slice(0, 160)}`);
  return r.json();
}
async function save(ms = 15000) {
  clearTimeout(timer);
  timer = null;
  if (busy) await busy;
  if (!waiting.size && !reports.length && started) return;
  busy = (async () => {
    const batch = [...waiting.values()], sent = reports;
    waiting.clear();
    reports = [];
    try {
      const a = await send({ at: Date.now(), rooms: batch.map(roomPart), reports: sent, ...(started ? { heard } : { start: true }) }, ms);
      started = true;
      ({ heard } = a);
      if (trouble) log.info('saving_again', { after: trouble });
      trouble = 0;
      lastSaved = Date.now();
      count('saves');
      if (a.out?.length) hooks.closed(new Set(a.out));
      if (a.removed?.length) hooks.removed(new Set(a.removed));
      if (a.gone?.length) hooks.gone(new Set(a.gone));
    } catch (e) {
      trouble++;
      count('save_failures');
      log.warn('save_history', { message: e.message, tries: trouble });
      putBack(batch, sent);
      timer ||= setTimeout(save, Math.min(300000, EVERY_MS * 2 ** trouble));
    }
  })();
  try { await busy; } finally { busy = null; }
}
/** The last of it, when this server is about to stop. */
export const saveNow = () => (savingOn ? save(3000).catch(() => {}) : Promise.resolve());
export const savingState = () => (savingOn ? { on: true, ok: !trouble, waiting: waiting.size, last: lastSaved ? Math.round((Date.now() - lastSaved) / 1000) : null } : { on: false });

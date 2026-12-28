// Saving what happens in rooms: who was there, what was said and which songs played. Everything that happens is an entry on
// one list, and every few seconds the list goes to the database, so a slow or sleeping database never holds up a room.
// With storage (Redis) the list is written down there too. If this server dies without a word, another copy of it, or this
// one once it's back, finds the list and finishes the job. Off without accounts.
//
// Voice, screens, files from people's own phones, and jams without internet are never saved.
import crypto from 'node:crypto';
import { config } from './config.js';
import { log, count, gauge, safely, timing } from './log.js';
import * as store from './store.js';
import { publicId } from './text.js';
import { moment } from './rooms/model.js';

export const savingOn = !!(config.supabaseUrl && config.supabaseKey && config.recordKey);
const EVERY_MS = config.saveMs, BEAT_MS = 60000;
const MOST = 5000; // entries that wait while the database is out of reach
const PIECE = 500; // entries in one call: Supabase stops a call that takes longer than 3 seconds
const KEEP = ['removed', 'report']; // when too many are waiting, these go last

const me = crypto.randomBytes(4).toString('hex'); // keeps this server's keys apart from those of other copies
const waiting = new Map(); // key -> { key, n, room, k: what kind of thing, x: the thing }, oldest first
const there = new Set();   // rooms with people in them, to save that they're still there
let number = 0, timer = null, line = Promise.resolve(), trouble = 0, lastSaved = 0, started = false;
let heard; // how far the database has told this server what was deleted
const hooks = { rooms: () => [], closed: () => {}, removed: () => {}, gone: () => {} };
/** Tells this file where the rooms are, and what to do when accounts are closed or deleted, or a message is deleted. */
export function startSaving(h) {
  Object.assign(hooks, h);
  if (!savingOn) return;
  timer = setTimeout(save, 2000); // the first call asks what was deleted while this server was off
  setInterval(safely('still_here', () => { for (const r of hooks.rooms()) if (r.users.size) { there.add(r); plan(); } }), BEAT_MS).unref?.(); // who's still here
  if (!store.enabled) return;
  setInterval(() => takeOver().catch(e => log.warn('take_over', { message: e.message })), config.beatMs).unref?.();
  store.onBack(() => { // storage may have forgotten everything, or missed that something was saved: write it all down anew
    store.forgetUnsaved().catch(() => {});
    told.clear();
    for (const all = [...waiting.values()]; all.length;) writeDown(all.splice(0, PIECE));
  });
}
gauge('unsaved', () => waiting.size);

const plan = () => { timer ||= setTimeout(save, trouble ? Math.min(300000, EVERY_MS * 2 ** trouble) : EVERY_MS); };
const soon = () => { clearTimeout(timer); timer = setTimeout(save, 500); };

/** What the database keeps about a room, and who is in it. (`place`: a room from the list of a server that died.) */
const placeOf = room => room.place || {
  id: room.uid, code: room.code, name: room.name, owner: /^a:/.test(room.ownerClientId || '') ? room.ownerClientId.slice(2) : null, public: !!room.settings.public, created: room.createdAt,
  here: [...room.users.values()].filter(u => u.account).map(u => ({ u: u.account, came: u.came })),
};
const placeKey = room => room.key || `${me} ${room.uid}`;
const told = new Map(); // what's written down about rooms, by their key
function writeDown(list, done = []) {
  if (!store.enabled) return;
  const fields = {};
  for (const e of list) {
    if (waiting.get(e.key) !== e) continue; // there was no room for it
    const p = placeKey(e.room), place = JSON.stringify(placeOf(e.room));
    if (told.get(p) !== place) { told.set(p, place); fields[p] = place; }
    fields[e.key] = JSON.stringify({ n: e.n, p, k: e.k, x: e.x });
  }
  store.keepUnsaved(fields, done);
}
/** Too much is waiting: the oldest goes, but what was deleted or reported only when there's nothing else. Returns the keys. */
function shorten() {
  const out = [];
  while (waiting.size > MOST) {
    let key = waiting.keys().next().value;
    for (const e of waiting.values()) if (!KEEP.includes(e.k)) { ({ key } = e); break; }
    waiting.delete(key);
    out.push(key);
  }
  if (out.length) count('unsaved_lost', out.length);
  return out;
}
/** Something happened: it goes on the list. The same key again replaces what's there. */
function note(room, k, x, key = '', done = []) {
  const n = ++number, e = { key: key || `${me}-${n}`, n: waiting.get(key)?.n || n, room, k, x };
  waiting.set(e.key, e);
  writeDown([e], [...done, ...shorten()]);
  plan();
}
const ifOn = fn => (room, ...rest) => { if (savingOn && room.uid) fn(room, ...rest); };

export const entered = ifOn((room, user) => {
  if (user.account) note(room, 'entered', { u: user.account, since: Math.min(user.came, room.messages[0]?.ts ?? user.came), at: user.came }); // they were shown the messages from before
});
/** `at`: the room's moment when they left. What's said from then on isn't theirs to read. */
export const left = ifOn((room, user, at) => { if (user.account && user.came) note(room, 'left', { u: user.account, came: user.came, at }); });
export const said = ifOn((room, msg, user) => {
  if (user.account) note(room, 'messages', { id: msg.id, u: user.account, at: msg.ts, text: msg.text, ...(msg.replyTo ? { re: msg.replyTo.id } : {}), ...(msg.pin ? { pin: msg.pin } : {}) }, `said ${msg.id}`);
});
export const reacted = ifOn((room, msg) => { if (msg.user) note(room, 'reactions', { [msg.id]: Object.fromEntries(Object.entries(msg.reactions).map(([e, who]) => [e, who.length])) }, `reacted ${msg.id}`); });
export const unsaid = ifOn((room, id) => note(room, 'removed', id, `removed ${id}`, [`said ${id}`, `reacted ${id}`].filter(key => waiting.delete(key))));
/** The account of whoever added a song, by their public id. They may be on another copy, or have left before this one started. */
const adder = (room, pid) => room.members.find(m => m.startsWith('a:') && publicId(m) === pid)?.slice(2) || null;
export const played = ifOn((room, item) => {
  if (item.hidden || item.src === 'game') return;
  const art = String(item.art || ''), url = String(item.page || item.url || '');
  note(room, 'plays', {
    id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`, u: adder(room, item.byPid), at: moment(room),
    song: { src: item.src, ref: String(item.ref || '').slice(0, 1000), type: item.type, title: item.title, author: item.author || '', duration: Math.round(item.duration || 0), art: art.startsWith('https:') ? art.slice(0, 600) : '', ...(item.live ? { live: true } : {}), ...(url.startsWith('https:') && !['file', 'copy'].includes(item.src) ? { url: url.slice(0, 1000) } : {}) },
  });
});
export const ended = ifOn(room => note(room, 'ended', Date.now()));
export const report = ifOn((room, r) => { note(room, 'report', { ref: crypto.randomUUID(), ...r }); count('reports'); soon(); });

/** Entries, and rooms that only want to say who's there, the way the database takes them: by room. */
function byRoom(items) {
  const rooms = new Map(), reports = [];
  for (const i of items) {
    const { room = i, k, x } = i;
    let r = rooms.get(room);
    if (!r) rooms.set(room, r = { at: Math.max(Date.now(), room.clock || 0), ...placeOf(room) });
    if (k === 'report') reports.push(x);
    else if (k === 'reactions') r.reactions = Object.assign(r.reactions || {}, x);
    else if (k === 'ended') r.ended = x;
    else if (k) (r[k] ||= []).push(x);
  }
  return { rooms: [...rooms.values()], reports };
}
/** Text the way Postgres can keep it: without half an emoji (cutting a text can leave one) and without the character number 0. */
const storable = (key, v) => (typeof v === 'string' ? v.toWellFormed().replaceAll('\0', '') : v);
async function send(items, ms) {
  const t0 = performance.now();
  const batch = { at: Date.now(), ...byRoom(items), ...(started ? { heard } : { start: true }) };
  const r = await fetch(`${config.supabaseUrl}/rest/v1/rpc/record`, { method: 'POST', redirect: 'error', headers: { apikey: config.supabaseKey, 'content-type': 'application/json' }, body: JSON.stringify({ key: config.recordKey, batch }, storable), signal: AbortSignal.timeout(ms) });
  if (!r.ok) {
    const code = (await r.json().catch(() => null))?.code || ''; // what Postgres calls it: https://www.postgresql.org/docs/current/errcodes-appendix.html
    throw Object.assign(new Error(`${r.status} ${code}`.trim()), { slow: code === '57014', refused: r.status === 413 || /^((22|23|54)...|57014|PGRST102)$/.test(code) });
  }
  const a = await r.json();
  started = true;
  ({ heard } = a);
  lastSaved = Date.now();
  count('saves');
  timing('save', performance.now() - t0);
  if (a.out?.length) hooks.closed(new Set(a.out));
  if (a.removed?.length) hooks.removed(new Set(a.removed));
  if (a.gone?.length) hooks.gone(new Set(a.gone));
}
/** Hands over a piece of the list. When the database refuses it, that can be because of a single entry. Then the piece goes in
 *  halves, until that one is found and left out: it mustn't hold up what everyone else said. */
async function put(items, ms) {
  try { await send(items, ms); } catch (e) {
    if (!e.refused || (e.slow && items.length < 2)) throw e;
    if (items.length > 1) { const half = items.length >> 1; await put(items.slice(0, half), ms); return put(items.slice(half), ms); }
    await send([], ms); // does it take anything at all? If it doesn't, this throws, and everything stays on the list
    count('unsaved_refused');
    log.error('save_refused', e, { kind: items[0]?.k || 'room' });
  }
  const done = [];
  for (const i of items) if (!i.k) there.delete(i); else if (waiting.get(i.key) === i) { waiting.delete(i.key); done.push(i.key); } // (unless it was replaced meanwhile)
  const still = new Set([...waiting.values()].map(e => placeKey(e.room)));
  for (const key of told.keys()) if (!still.has(key)) { told.delete(key); done.push(key); }
  store.keepUnsaved({}, done);
}
const save = (ms = 15000) => (line = line.then(async () => {
  clearTimeout(timer);
  timer = null;
  try {
    for (;;) {
      const items = [...there, ...waiting.values()].slice(0, PIECE);
      if (!items.length && started) break;
      await put(items, ms);
      if (items.length < PIECE) break;
    }
    if (trouble) log.info('saving_again', { after: trouble });
    trouble = 0;
  } catch (e) {
    trouble++;
    count('save_failures');
    log.warn('save_history', { message: e.message, tries: trouble });
    plan();
  }
  if (waiting.size) plan();
}));

/** Finishes the job of copies that died: what's on their lists goes on this one's. */
async function takeOver() {
  for (const list of await store.leftBehind()) await inherit(list).catch(e => log.error('take_over', e));
}
async function inherit({ name, at, entries }) {
  const all = Object.entries(entries).map(([key, json]) => ({ key, ...JSON.parse(json) })), rooms = new Map(all.filter(x => !x.k).map(({ key, ...place }) => [key, { key, place }]));
  const list = all.filter(x => x.k && rooms.has(x.p) && !waiting.has(x.key)).sort((a, b) => a.n - b.n).map(({ key, p, k, x }) => ({ key, n: ++number, room: rooms.get(p), k, x }));
  // Whoever was there at the end was there until that server's last sign of life, or the last thing that happened.
  const times = new Map([...rooms.values()].filter(r => !r.place.at).map(r => [r, at]));
  for (const { room, k, x } of list) if (times.has(room) && ['entered', 'left', 'messages', 'plays'].includes(k)) times.set(room, Math.max(times.get(room), x.at));
  for (const [room, last] of times) room.place.at = last;
  for (const e of list) waiting.set(e.key, e);
  writeDown(list, shorten());
  await store.written();
  await store.forgetUnsaved(name);
  if (!list.length) return;
  count('unsaved_taken_over', list.length);
  log.info('took_over', { entries: list.length });
  soon();
}
/** The last of it, when this server is about to stop. */
export async function saveNow() {
  if (!savingOn) return;
  await save(3000);
  if (!waiting.size) await store.forgetUnsaved().catch(() => {});
}
export const savingState = () => (savingOn ? { on: true, ok: !trouble, waiting: waiting.size, last: lastSaved ? Math.round((Date.now() - lastSaved) / 1000) : null } : { on: false });

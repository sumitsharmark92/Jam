// Planned parties: a room with a start time. Songs added before it wait in the queue. At that second the
// music starts by itself, for everyone at once, whether or not a host is looking.
//
// Free storage can be wiped between today and Saturday, so the invite link itself holds what's needed to
// set the party up again: time, name, host. It's sealed by the server, so nobody can write their own.
import { seal, sealFits } from '../auth.js';
import { accountsOn, NEEDS_ACCOUNT } from '../accounts.js';
import * as sources from '../sources/index.js';
import * as store from '../store.js';
import { clean, decent } from '../text.js';
import { sharedLimit } from '../limits.js';
import { log, count } from '../log.js';
import { LEAD_NEW_MS } from '../../shared/timeline.js';
import { rooms, allUsers, exclusive, gameOn, getRoom, newRoom, touch } from './model.js';
import { broadcast, systemMsg } from './state.js';
import { makeItem, startMedia } from './playback.js';
import { groupPicks } from './taste.js';
import { endGame } from './game.js';
import { answering, identity, scheduleHandOver } from './lifecycle.js';

/** Phones hear about the first song this long before the start, so they can load it and begin on the second. */
const WARM_MS = 1500;
const DAY = 24 * 3600 * 1000;
/** For this long after its time, a party that got lost can still be set up again from its link. */
const LATE_MS = DAY / 2;
const FAR_MS = 60 * DAY;
const MAX_COMING = 300;
/** Places on one party's guest list for people at the same address (a hostel, a mobile network), in an hour. One person with many
 *  made-up names can't fill the list. */
const mayCome = sharedLimit('coming', 40, 3600 * 1000);

export const waiting = room => !!room.plan && !room.plan.started;
/** The party's evening isn't over yet (its long link still matters). */
export const partyOn = (plan, now = Date.now()) => !!plan && now < plan.at + LATE_MS;

/** A real time zone name, or ''. */
export function cleanZone(tz) {
  if (typeof tz !== 'string' || !/^[A-Za-z0-9_+\-/]{1,40}$/.test(tz)) return '';
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } catch { return ''; }
}
function cleanTime(p, now = Date.now()) {
  const at = Math.round(Number(p?.at));
  return Number.isFinite(at) && at > now + 2000 && at < now + FAR_MS ? { at, tz: cleanZone(p.tz) } : null;
}
export const newPlan = (p, owner) => { const t = cleanTime(p); return t && { ...t, started: false, owner: owner.pid, coming: { [owner.pid]: { name: owner.name, face: owner.face } } }; };

// ---------- the link ----------
const sealed = (code, x) => `party:${JSON.stringify([code, x.t, x.n, x.o, x.h, x.z])}`;
/** What goes on the end of the invite link. */
export function linkOf(room) {
  const { at, tz, owner } = room.plan;
  const x = { t: at.toString(36), n: room.name, o: owner, h: room.hostName, z: tz };
  return new URLSearchParams({ ...x, s: seal(sealed(room.code, x)) }).toString();
}
/** The party in a genuine link, while it still matters. */
export function readLink(code, q, now = Date.now()) {
  if (!q || typeof q !== 'object') return null;
  const x = { t: String(q.t || ''), n: String(q.n || ''), o: String(q.o || ''), h: String(q.h || ''), z: String(q.z || '') };
  if (!sealFits(String(q.s || ''), sealed(code, x))) return null;
  const plan = { at: parseInt(x.t, 36), tz: cleanZone(x.z), started: false, owner: x.o, coming: {} };
  return partyOn(plan, now) ? { name: decent(x.n, 40), host: decent(x.h, 24), plan } : null;
}
/** The room for this code. One that was lost with the storage is set up again from its link. */
export async function findRoom(code, q) {
  const room = await getRoom(code);
  if (room) return room;
  const party = readLink(code, q);
  if (!party || await store.wasEnded(code).catch(() => false)) return null;
  const again = rooms.get(code) || newRoom(code, null); // someone else may have done this meanwhile
  if (!rooms.has(code)) {
    Object.assign(again, { name: party.name || again.name, autoName: false, hostName: party.host, plan: party.plan });
    rooms.set(code, again);
    count('parties_restored');
    await exclusive(again, () => touch(again));
  }
  return again;
}

/** What people in the room, and people with the link, may see. */
export function publicPlan(room, max = 60) {
  if (!partyOn(room.plan)) return null;
  const { at, tz, started, owner, coming } = room.plan, all = Object.entries(coming);
  return { at, tz, started, coming: all.slice(0, max).map(([pid, c]) => ({ pid, name: c.name, face: c.face || '', ...(pid === owner ? { host: true } : {}) })), count: all.length };
}

// ---------- starting ----------
/** Sets the timer for the start. Also catches a party whose time came while nobody was here. */
export function armPlan(room) {
  clearTimeout(room.timers.plan);
  delete room.timers.plan;
  if (!waiting(room)) return;
  room.timers.plan = setTimeout(() => begin(room).catch(e => { log.error('party', e); }), Math.max(0, Math.min(2 ** 31 - 1, room.plan.at - WARM_MS - Date.now())));
}
/** When nobody put a song in the queue: something people here like, or what's popular. */
async function opener(room) {
  const [pick] = (await groupPicks(room, 1).catch(() => ({ picks: [] }))).picks;
  if (pick) return pick;
  const list = await sources.browse('trending').catch(() => []) || [];
  return list[Math.floor(Math.random() * Math.min(10, list.length))] || null;
}
export async function begin(room, by = '') {
  if (rooms.get(room.code) !== room || !waiting(room)) return;
  if (!by && Date.now() < room.plan.at - WARM_MS - 500) return armPlan(room); // the timer can't count further than 24 days, or the time was moved
  if (!(await allUsers(room)).length) return; // nobody yet. The first to arrive starts it.
  const first = room.queue.length ? null : await opener(room);
  await exclusive(room, async () => {
    if (!waiting(room)) return;
    if (gameOn(room)) endGame(room, true);
    room.plan.started = true;
    const item = room.queue.shift() || (first && makeItem(first, null, { auto: true })), soon = Date.now() + LEAD_NEW_MS;
    systemMsg(room, by ? `${by} started the party` : 'It’s time. Enjoy the party!', 'party');
    if (item) startMedia(room, item, '', { at: by ? soon : Math.max(room.plan.at, soon) });
    else { touch(room); broadcast(room, 'party', 'meta'); }
    count('parties_started');
    if (!(await allUsers(room)).some(u => u.clientId === room.hostClientId)) scheduleHandOver(room);
  });
}

// ---------- the calendar file ----------
const stamp = ms => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
const icsText = s => String(s).replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
/** Lines in a calendar file may be 75 bytes long; longer ones continue on the next line after a space. */
function fold(line) {
  const out = [];
  let part = '', size = 0;
  for (const c of line) { const n = Buffer.byteLength(c); if (size + n > 73) { out.push(part); part = ''; size = 0; } part += c; size += n; }
  return [...out, part].join('\r\n ');
}
export function calendarFile({ code, name, at, link, site }) {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OneMeet//Party//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${code}-${stamp(at)}@${site}`, `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(at)}`, `DTEND:${stamp(at + 3 * 3600 * 1000)}`, `SUMMARY:${icsText(name)}`, `DESCRIPTION:${icsText(`Listen together on OneMeet: ${link}`)}`, `URL:${link}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(`${name} starts in 10 minutes`)}`, 'TRIGGER:-PT10M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join('\r\n');
}

// ---------- commands ----------
export function register(on, socket, ctx) {
  const wrap = answering(socket, ctx);
  // "I'm coming", from the invite page: no need to be in the room for it.
  wrap('room:rsvp', async (p, reply) => {
    const code = clean(p.code, 6).toUpperCase(), gone = { ok: false, reason: 'not_found', error: 'This party isn’t on any more.' };
    if (!/^[A-Z2-9]{6}$/.test(code)) return reply(gone);
    if (!await ctx.allowJoin()) return reply({ ok: false, reason: 'slow_down', error: 'Too many tries. Wait a minute and try again.' });
    if (accountsOn && !socket.data.account) return reply({ ...NEEDS_ACCOUNT, error: 'Sign in to say you’re coming.' });
    const r = await findRoom(code, p.party), user = identity(socket, p);
    if (!r?.plan) return reply(gone);
    await exclusive(r, async () => {
      if (r.bans.includes(user.clientId)) return reply({ ok: false, reason: 'banned', error: 'You were removed from this room.' });
      if (!r.plan) return reply(gone);
      const { coming } = r.plan, had = coming[user.pid];
      if (p.coming === false) delete coming[user.pid];
      else if (!had && (Object.keys(coming).length >= MAX_COMING || !await mayCome(`${code}|${ctx.ip}`))) return reply({ ok: false, error: 'The guest list is full. You can still come in when it starts.' });
      else coming[user.pid] = { name: user.name, face: user.face };
      if (p.coming !== false && !had) systemMsg(r, `${user.name} is coming`, 'join');
      touch(r); broadcast(r, 'party', 'meta');
      reply({ ok: true, coming: p.coming !== false, pid: user.pid, plan: publicPlan(r, 12) });
    });
  });

  // Hosts: another time, start now, or call it off (the room stays).
  on('room:plan', async (r, p, reply, user) => {
    if (!r.plan || r.plan.started) return reply({ ok: false, error: 'There’s no party planned here.' });
    if (p.start) { await begin(r, user.name); return reply({ ok: true }); }
    if (p.off) {
      await exclusive(r, () => { r.plan = null; armPlan(r); touch(r); systemMsg(r, `${user.name} called the party off`); broadcast(r, 'party', 'meta'); });
      return reply({ ok: true });
    }
    const time = cleanTime(p);
    if (!time) return reply({ ok: false, error: 'Pick a time in the next 60 days.' });
    await exclusive(r, () => { Object.assign(r.plan, time); armPlan(r); touch(r); systemMsg(r, `${user.name} moved the party to another time`); broadcast(r, 'party', 'meta'); });
    reply({ ok: true });
  }, { control: true, own: true });
}

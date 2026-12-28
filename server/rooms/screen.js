// A phone's whole screen, shared by the Android app (see android/), because no browser on a phone can do that.
//
// The page asks for a ticket and hands it to the app. The app says in plain words which room will see the screen, and comes in
// with the ticket on a connection of its own. From then on there's a screen in the room, and it belongs to the person, not to
// their page: Android may close the browser while they show something else. The app isn't a person in the room, it isn't told
// what's said there, and it may do nothing but show this one screen. It keeps its name through lost signals and changes of
// network, with the pass it got when it came in.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { readNote, writeNote } from '../auth.js';
import { publicId } from '../text.js';
import { count, log } from '../log.js';
import * as store from '../store.js';
import { net, rooms, allUsers, exclusive, getRoom, peopleIn, touch } from './model.js';
import { broadcast, systemMsg } from './state.js';
import { answering } from './lifecycle.js';

const TICKET_MS = 5 * 60000, PASS_MS = 12 * 3600000;
const GRACE_MS = config.dropMs * 3;   // how long a share waits for a phone without signal
const LONELY_MS = 5 * 60000;          // nobody left in the room to look at it
/** All that the app's connection may send, once it's in. */
export const SCREEN_EVENTS = new Set(['screen:join', 'screen:stop', 'rtc:signal', 'time:ping', 'disconnect', 'disconnecting']);

const seats = new Map(); // on this copy: name of the share → { conn: the app's connection, timer: running while it's gone }
const missing = new Map(); // shares that no copy has a connection for: since when
const OLD = { ok: false, reason: 'old', error: 'That took too long. Go back to the room and tap Share again.' };
const OVER = { ok: false, reason: 'over', error: 'That room has ended.' };
const LEFT = { ok: false, reason: 'left', error: 'You’re not in that room any more.' };
const TAKEN = { ok: false, reason: 'taken', error: 'Someone else is already sharing.' };

/** Is somebody else showing something right now? */
export async function taken(r, by, conn = '') {
  if (!r.sharerId || r.sharerId === conn) return false;
  if (r.screen?.id === r.sharerId) return r.screen.who !== by || !!conn; // (their own phone is showing: a new ticket may take over, their laptop may not)
  return (await allUsers(r)).some(u => u.id === r.sharerId);
}
/** The share is over. Everyone in the room hears it, and so does the app. Call it inside exclusive(). */
export function endScreen(r, why) {
  const s = r.screen;
  if (!s) return;
  r.screen = null;
  if (why !== 'lost') r.screenOver = [...r.screenOver, s.id].slice(-10); // a phone that's back after a long silence may go on; one that was stopped may not
  if (r.sharerId === s.id) r.sharerId = null;
  clearTimeout(seats.get(s.id)?.timer);
  seats.delete(s.id); missing.delete(s.id);
  store.removePresence(r.code, s.id).catch(() => {});
  net.io.to(s.id).emit('screen:end', { why });
  net.io.in(s.id).socketsLeave(s.id);
  net.io.to(r.code).emit('screen:stopped', { sharerId: s.id });
  touch(r);
  broadcast(r, 'screen', 'meta');
}
/** The room itself is over. */
export function screenOver(r) {
  if (!r.screen) return;
  net.io.to(r.screen.id).emit('screen:end', { why: 'over' });
  clearTimeout(seats.get(r.screen.id)?.timer);
  seats.delete(r.screen.id);
}
/** Somebody left the room, or was removed: their screen goes with them. (Not when only their page is lost.) */
export const takeScreenAlong = (r, clientId) => { if (r.screen?.who === clientId) endScreen(r, 'left'); };
/** The last person is gone. Their phone may still be showing something, to nobody. */
export function screenAlone(r) {
  if (!r.screen || r.timers.screen) return;
  r.timers.screen = setTimeout(() => { delete r.timers.screen; exclusive(r, async () => { if (r.screen && !(await allUsers(r)).length) endScreen(r, 'alone'); }).catch(e => log.warn('screen_alone', { message: e.message })); }, LONELY_MS);
}

/** Does any copy of the server still have the app's connection? `conn` names it. */
async function connectionOf(r, id) {
  if (!store.enabled) return seats.get(id)?.conn || null;
  try { return (await store.getScreen(r.code, id))?.conn || null; } catch { return seats.get(id)?.conn || 'unknown'; }
}
/** The app's connection is lost. If it's back in time, on this copy or on another, nobody hears about it. */
function lost(socket) {
  const { id, code } = socket.data.screen, seat = seats.get(id);
  if (net.closing || seat?.conn !== socket.id) return;
  seat.timer = setTimeout(async () => {
    const r = rooms.get(code) || await getRoom(code).catch(() => null);
    if (seats.get(id) === seat) seats.delete(id);
    if (!r) return;
    await exclusive(r, async () => {
      if (r.screen?.id !== id) return;
      const now = await connectionOf(r, id);
      if (!now || now === socket.id) endScreen(r, 'lost');
    }).catch(e => log.warn('screen_lost', { message: e.message }));
  }, GRACE_MS);
}
/** Every now and then (see sweep in lifecycle.js): the copy that had the app's connection may have died with it. */
export async function checkScreen(r) {
  const { id } = r.screen || {};
  if (!id || await connectionOf(r, id)) { missing.delete(id); return; }
  if (!missing.has(id)) missing.set(id, Date.now());
  if (Date.now() - missing.get(id) < GRACE_MS) return;
  await exclusive(r, async () => { if (r.screen?.id === id && !await connectionOf(r, id)) endScreen(r, 'lost'); });
}

export function register(on, socket, ctx) {
  const wrap = answering(socket, ctx);

  // ----- the page -----
  on('screen:ticket', async (r, p, reply, user) => {
    if (await taken(r, user.clientId)) return reply(TAKEN);
    const id = `screen-${crypto.randomBytes(9).toString('hex')}`;
    reply({ ok: true, id, ticket: writeNote('screen ticket', { id, code: r.code, room: r.uid, who: user.clientId, name: user.name }, TICKET_MS) });
  });

  // ----- the app -----
  /** The room a ticket or pass is for, and who came with it. Or why not. */
  const read = async (note, fresh) => {
    if (!note) return { no: OLD };
    if (!await ctx.allowJoin()) return { no: { ok: false, reason: 'slow_down', error: 'Too many tries. Wait a minute and try again.' } };
    const r = await getRoom(note.code);
    if (!r || (r.uid !== note.room && !r.rebuilt)) return { no: OVER };
    const users = await allUsers(r);
    if (r.bans.includes(note.who) || (fresh && !users.some(u => u.clientId === note.who))) return { no: LEFT };
    return { r, users };
  };
  // Before anything is shown: which room is this ticket for, and who would be sharing?
  wrap('screen:look', async (p, reply) => {
    const note = readNote('screen ticket', p.ticket), { r, users, no } = await read(note, true);
    if (no) return reply(no);
    if (await taken(r, note.who)) return reply(TAKEN);
    reply({ ok: true, room: r.name, name: note.name, others: peopleIn(users) - 1 });
  });
  // The screen comes in, for the first time (ticket) or again after a lost signal (pass).
  wrap('screen:join', async (p, reply) => {
    const ticket = readNote('screen ticket', p.ticket), note = ticket || readNote('screen pass', p.pass), { r, no } = await read(note, !!ticket);
    if (no) return reply(no);
    await exclusive(r, async () => {
      const again = r.screen?.id === note.id;
      if (!again) {
        if (await taken(r, note.who)) return reply(TAKEN);
        if (r.screenOver.includes(note.id)) return reply({ ok: false, reason: 'ended', error: 'Sharing was stopped.' });
        if (r.screen) endScreen(r, 'again');
      }
      // The old connection may still look alive (on any copy): from now on this one counts. (The others leave a moment later, so this one is named.)
      net.io.in(note.id).except(socket.id).socketsLeave(note.id);
      clearTimeout(seats.get(note.id)?.timer);
      seats.set(note.id, { conn: socket.id, timer: null });
      missing.delete(note.id);
      socket.data.screen = { id: note.id, code: r.code };
      socket.data.room = r.code;
      socket.join(note.id);
      await store.setPresence(r.code, { id: note.id, screen: true, conn: socket.id }).catch(() => {});
      if (!again) {
        r.screen = { id: note.id, who: note.who, pid: publicId(note.who), name: note.name };
        r.sharerId = note.id;
        touch(r);
        net.io.to(r.code).emit('screen:started', { sharerId: note.id, name: note.name, pid: r.screen.pid });
        systemMsg(r, `${note.name} started sharing their phone’s screen`);
        broadcast(r, 'screen', 'meta');
        count('phone_screens');
      }
      reply({ ok: true, id: note.id, room: r.name, pass: writeNote('screen pass', { id: note.id, code: r.code, room: r.uid, who: note.who, name: note.name }, PASS_MS) });
    });
  });
  socket.on('disconnect', () => { if (socket.data.screen) lost(socket); });
}

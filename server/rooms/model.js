// A room: what it holds, who may do what, and how it's saved and shared between server copies.
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import * as store from '../store.js';
import { log, count, timing } from '../log.js';

export const rooms = new Map();
export const net = { io: null, closing: false }; // the Socket.IO server, set once at start
export const hooks = {
  changed: () => {},  // a newer version of a room was loaded: set the timers again
  saved: () => {},    // the music or the game changed here: tell the other server copies
  tastes: () => {},   // someone added or removed their likes
  together: () => {}, // storage takes things again after a while without: make up with the other server copies
  over: () => {},     // this room was ended on another server copy, and the news of it didn't get here
};

export const PERMS = { play: ['everyone', 'hosts'], add: ['everyone', 'hosts'], skip: ['everyone', 'hosts'], reorder: ['everyone', 'hosts'], chat: ['everyone', 'hosts'], games: ['everyone', 'hosts'] };
const DEFAULT_PERMS = { play: 'everyone', add: 'everyone', skip: 'everyone', reorder: 'everyone', chat: 'everyone', games: 'everyone' };
/** Among friends everybody may do these. When strangers can walk in, they're the hosts', until a host says otherwise. */
export const AMONG_FRIENDS = ['play', 'reorder', 'games'];
export const PERM_ERRORS = {
  play: 'Only the host can play, pause or change songs in this room.',
  add: 'Only the host can add songs in this room.', skip: 'Only the host can skip songs in this room.',
  reorder: 'Only the host can reorder the queue.', chat: 'Only the host can chat in this room right now.', games: 'Only the host can start games in this room.',
};
export const THEMES = ['auto', 'marigold', 'rose', 'ocean', 'forest'];
export const MESSAGES = 150; // a room keeps this many
/** With storage, a quiet room can leave memory soon; without it, memory is the only copy. */
export const EMPTY_KEEP_MS = store.enabled ? 10 * 60 * 1000 : 6 * 3600 * 1000;

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export async function newCode() {
  for (;;) {
    const c = Array.from({ length: 6 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
    if (!rooms.has(c) && !(await store.roomExists(c))) return c;
  }
}
let nextId = Date.now() % 1e9;
export const newItemId = () => nextId++;

/** One more for this name. People choose their names, so it can be a word that every object knows already, like "constructor". */
export const tally = (table, name) => { table[name] = (Object.hasOwn(table, name) ? table[name] : 0) + 1; };
export const freshStats = () => ({ since: Date.now(), songs: {}, reactions: {}, messages: 0, peak: 0, plays: 0, winners: {}, djs: {}, who: {} }); // who: pid -> [name, look], for the picture at the end
const defaultSettings = () => ({ locked: false, approval: false, public: false, autoplay: true, capacity: 50, description: '', source: 'any', repeat: 'off', turns: false, perms: { ...DEFAULT_PERMS } });

/** Until someone names it, a room is called after whoever started it. */
export const defaultName = name => (name && name !== 'Guest' ? `${name}’s room` : 'Our room');

export function newRoom(code, owner) {
  return {
    code, uid: crypto.randomUUID(), // codes are used again one day, this never is: saved history belongs to it
    name: defaultName(owner?.name), autoName: true, theme: 'auto', createdAt: Date.now(), lastActive: Date.now(), rev: 0, clock: 0,
    ownerClientId: owner?.clientId || null, hostClientId: owner?.clientId || null, hostName: owner?.name || '',
    coHosts: [], muted: [], bans: [], banNames: {}, members: owner ? [owner.clientId] : [], blocked: [], // blocked: people the owner never wants to see
    settings: defaultSettings(),
    // the timeline (see shared/timeline.js)
    media: null, playing: false, position: 0, at: Date.now(), parked: false, emptySince: null,
    queue: [], auto: [], pending: [], history: [], messages: [], unsaid: [], stats: freshStats(), songReactions: {}, pins: {}, voice: [],
    sharerId: null, screen: null, screenOver: [], skipVotes: new Set(), game: null, hostAwaySince: null,
    plan: null, // a planned party (see plan.js)
    loud: null, // phones playing as one speaker (see loud.js)
    show: null, // a radio show: who is on air (see show.js)
    reels: null, // reels everyone watches together (see reels.js)
    rebuilt: false, // set up again from people's phones, after the server lost it (see lifecycle.js)
    // this server copy only
    users: new Map(), timers: {}, reports: null, autoBusy: false, line: [], working: false, reacted: {}, pinning: [], tastes: new Map(), picks: null, places: new Map(), usedAt: Date.now(),
    sent: {}, pictures: new Map(), // what everyone here was sent last (see state.js), and covers when there's no storage (see covers.js)
  };
}

const SAVED = ['code', 'uid', 'name', 'autoName', 'theme', 'createdAt', 'lastActive', 'rev', 'clock', 'ownerClientId', 'hostClientId', 'hostName', 'coHosts', 'muted', 'bans', 'banNames', 'members', 'blocked',
  'settings', 'media', 'playing', 'position', 'at', 'parked', 'emptySince', 'queue', 'auto', 'pending', 'history', 'messages', 'unsaid', 'stats', 'songReactions', 'pins', 'reels', 'voice', 'sharerId', 'screen', 'screenOver', 'hostAwaySince', 'plan', 'loud', 'show', 'rebuilt'];

function snapshot(room) {
  const s = {};
  for (const k of SAVED) s[k] = room[k];
  s.game = room.game ? { ...room.game, scores: [...(room.game.scores || new Map())] } : null;
  s.skipVotes = [...room.skipVotes];
  return s;
}
/** Two copies can be apart for a while, when storage is out of reach. Then everything that was said on either of them stays, and
 *  what was deleted on either of them goes. For the rest, the newer version counts. */
function talk(newer, older) {
  const unsaid = [...new Set([...older.unsaid || [], ...newer.unsaid || []])].slice(-2 * MESSAGES), gone = new Set(unsaid), known = new Set((newer.messages || []).map(m => m.id));
  const missing = (older.messages || []).filter(m => !known.has(m.id) && !gone.has(m.id)), messages = (newer.messages || []).filter(m => !gone.has(m.id));
  return { unsaid, messages: missing.length ? [...missing, ...messages].sort((a, b) => a.ts - b.ts).slice(-MESSAGES) : messages };
}
function applySnapshot(room, s) {
  const words = talk(s, room), clock = Math.max(room.clock, s.clock || 0); // never backwards, whichever copy was ahead
  for (const k of SAVED) if (k !== 'code' && s[k] !== undefined) room[k] = s[k];
  Object.assign(room, words, { clock });
  const base = defaultSettings();
  room.settings = { ...base, ...s.settings, perms: { ...base.perms, ...(s.settings?.perms || {}) } };
  if (room.settings.public && !s.settings?.perms?.play) room.settings.perms.play = 'hosts'; // saved before 7.4.0
  room.stats = { ...freshStats(), ...s.stats };
  room.game = s.game ? { ...s.game, scores: new Map(s.game.scores || []) } : null;
  room.skipVotes = new Set(s.skipVotes || []);
  for (const [id, u] of room.users) if (room.bans.includes(u.clientId)) room.users.delete(id); // removed by a host on another copy
  hooks.changed(room);
  return room;
}

// ---------- changing a room ----------
// With several server copies, two people can act on the same room at the same moment on different copies.
// So every change happens inside exclusive(): take the room's turn (a short claim in Redis), start from the
// newest saved version, change it, save it, give the turn back. Nobody's song, vote or message gets lost.
// Changes waiting on the same copy share one turn, which keeps busy rooms fast.
const section = new AsyncLocalStorage();
const current = room => { const s = section.getStore(); return s?.open && s.room === room ? s : null; };

/** Runs fn(room) as the only change to this room right now. Look things up on the internet before this, never inside. */
export function exclusive(room, fn) {
  if (!store.enabled || current(room)) try { return Promise.resolve(fn(room)); } catch (e) { return Promise.reject(e); }
  return new Promise((resolve, reject) => {
    room.line.push({ fn, resolve, reject });
    if (!room.working) work(room);
  });
}
async function work(room) {
  room.working = true;
  while (room.line.length) {
    await turn(room, room.line.splice(0, 50));
    if (room.line.length) await new Promise(r => setTimeout(r, 6 + Math.random() * 6)); // let another copy have a go
  }
  room.working = false;
}
/** Storage is out of reach, or full: this copy carries on alone, from memory. */
function onItsOwn(room, what, e) {
  room.alone = room.apart = true;
  count('storage_failures');
  log.warn(what, { message: e.message });
}
async function turn(room, jobs) {
  const here = { room, open: true, dirty: false, loud: false }, t0 = performance.now();
  let got = null, over = false;
  try {
    got = await store.claim(room.code);
    const s = got.rev > room.rev || !got.rev || room.alone ? await store.loadRoom(room.code) : null; // (0: nobody knows how new the saved one is)
    if (s?.rev > room.rev) applySnapshot(room, s); else if (s) Object.assign(room, talk(room, s));
    room.alone = false;
  } catch (e) { onItsOwn(room, 'claim', e); }
  const answers = [];
  await section.run(here, async () => {
    for (const job of jobs) try { answers.push([job.resolve, await job.fn(room)]); } catch (e) { answers.push([job.reject, e]); }
  });
  here.open = false;
  try {
    if (here.dirty && rooms.get(room.code) === room) over = !await store.saveRoom(snapshot(room), got?.token); // (not if it was just ended)
    else if (got?.token) await store.release(room.code, got.token);
  } catch (e) {
    onItsOwn(room, 'save', e);
    if (got?.token) store.release(room.code, got.token).catch(() => {}); // the next one shouldn't have to wait until this claim ends by itself
  }
  await store.written(); // and so is what goes to the database (see saving.js)
  timing('room_turn', performance.now() - t0);
  for (const [done, value] of answers) done(value); // answers go out only once the change is saved
  if (here.loud) hooks.saved(room);
  if (over) hooks.over(room); else if (room.apart && !room.alone) hooks.together(room);
}
/** Call after every change (inside exclusive): gives the room a new revision and has it saved. */
export function touch(room) {
  room.rev = Math.max(room.rev + 1, Date.now());
  room.lastActive = Date.now();
  if (!store.enabled) return;
  const here = current(room);
  if (here) { here.dirty = true; return; }
  count('unclaimed_changes'); // shouldn't happen, but must not lose the change
  store.saveRoom(snapshot(room)).catch(e => log.warn('save', { message: e.message }));
}
/** After an outage: agrees with the other copies (see turn and talk), and saves it as something new, so they all take it over. */
export const agree = room => exclusive(room, () => touch(room));
/** The music or game changed: other copies set their timers again once this is saved. */
export function loud(room) { const here = current(room); if (here) here.loud = true; }

/** Picks up what another server copy changed (keeps the people connected here). For reading; changes use exclusive. */
export async function refresh(room) {
  if (!store.enabled || current(room)) return room;
  const rev = await store.remoteRev(room.code).catch(() => 0);
  if (rev <= room.rev) return room;
  const s = await store.loadRoom(room.code).catch(() => null);
  return s && s.rev > room.rev ? applySnapshot(room, s) : room; // a change made here meanwhile is newer
}
export async function getRoom(code) {
  let room = rooms.get(code);
  if (room) return refresh(room);
  const s = await store.loadRoom(code).catch(() => null);
  if (!s) return null;
  room = rooms.get(code); // another join may have loaded it meanwhile
  if (room) return room;
  room = newRoom(code, null);
  rooms.set(code, room);
  return applySnapshot(room, s);
}
export function forget(room) {
  for (const t of Object.values(room.timers)) clearTimeout(t?.handle ?? t);
  room.timers = {};
  rooms.delete(room.code);
}

/** The room's own clock, for everything that ends up in someone's history. It never shows the same moment twice, so there's
 *  no doubt what came first: what somebody said, or somebody leaving. */
export const moment = room => (room.clock = Math.max(Date.now(), room.clock + 1));

// ---------- people and permissions ----------
export async function allUsers(room) {
  const local = [...room.users.values()];
  const remote = await store.getPresence(room.code).catch(() => null);
  if (!remote) return local;
  const byId = new Map(remote.map(u => [u.id, u]));
  for (const u of local) byId.set(u.id, u);
  return [...byId.values()];
}
export const peopleIn = users => new Set(users.map(u => u.clientId)).size;
export function roleOf(room, clientId) {
  if (clientId && clientId === room.ownerClientId) return 'owner';
  if (clientId && clientId === room.hostClientId) return 'host';
  return room.coHosts.includes(clientId) ? 'cohost' : 'member';
}
export const canControl = (room, clientId) => roleOf(room, clientId) !== 'member';
/** Room permission check. Always decided here, never by the browser. */
export const can = (room, clientId, perm) => canControl(room, clientId) || room.settings.perms?.[perm] === 'everyone';
export const gameOn = room => !!room.game && room.game.status !== 'over';

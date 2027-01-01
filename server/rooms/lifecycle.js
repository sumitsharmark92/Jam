// Rooms from start to finish: create, join, leave, previews, settings, ending, host hand-over and recaps.
import * as store from '../store.js';
import { config } from '../config.js';
import { makePass, readPass, readSession, secretLasts } from '../auth.js';
import { clean, decent, publicId } from '../text.js';
import { sharedLimit } from '../limits.js';
import { log, count, safely } from '../log.js';
import { asking } from '../visitors.js';
import { LEAD_RESUME_MS } from '../../shared/timeline.js';
import {
  rooms, net, AMONG_FRIENDS, PERMS, THEMES, EMPTY_KEEP_MS, agree, allUsers, canControl, defaultName, exclusive, forget, freshStats, gameOn, getRoom, moment, newCode, newRoom, peopleIn, refresh, roleOf, touch,
} from './model.js';
import { freeLight, HEARTS, lookOf } from '../../shared/looks.js';
import { HOST_GRACE_MS, broadcast, outsideView, systemMsg, wholeRoom } from './state.js';
import { arm, makeItem, onlyPocket, settle, topUp, wantOf } from './playback.js';
import { endGame, ensureClock } from './game.js';
import { bestMoment } from './pins.js';
import { swapPhone } from './loud.js';
import { swapSpeaker } from './show.js';
import { met } from './call.js';
import { armPlan, findRoom, newPlan, partyOn, readLink as readParty, waiting } from './plan.js';
import { breakSilence } from './opening.js';
import { readLink } from '../sources/index.js';
import { accountsOn, NEEDS_ACCOUNT } from '../accounts.js';
import * as saving from '../saving.js';
import { tidy } from './safety.js';
import { checkScreen, screenAlone, screenOver, takeScreenAlong } from './screen.js';
import { anyCover, find as findCovers, nameCovers } from './covers.js';

// By account where there is one, otherwise by address. A whole class can share one address.
const allowCreate = sharedLimit('create', 12, 10 * 60 * 1000), allowCreateHere = sharedLimit('create_here', accountsOn ? 120 : 40, 10 * 60 * 1000); // (a whole hostel, or a mobile network, can share one address)
export const allowJoin = sharedLimit('join', accountsOn ? 150 : 90, 60 * 1000); // joins and previews: stops people guessing codes
const CODE = /^[A-Z2-9]{6}$/;

/** The rooms strangers may join. With storage they're looked up at most every three seconds, however many people ask. */
let live = { at: 0, list: null };
function liveRooms() {
  if (store.enabled && Date.now() - live.at < 3000) return live.list;
  live = { at: Date.now(), list: (async () => {
    const list = await store.publicRooms().catch(() => null) || [...rooms.values()].filter(r => r.settings.public && r.users.size).sort((a, b) => b.lastActive - a.lastActive).slice(0, 12)
      .map(room => ({ room, people: peopleIn([...room.users.values()]) }));
    return list.map(({ room, people }) => outsideView(room, people));
  })() };
  return live.list;
}

/** A single emoji for the round picture people wear in the room (some are several characters joined together). */
// eslint-disable-next-line no-misleading-character-class
export const cleanFace = f => (typeof f === 'string' && f.length <= 11 && /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\u200d\ufe0f\u{1f3fb}-\u{1f3ff}]*$/u.test(f) ? f : '');

/** What a browser without an account is known by. Never something that looks like an account: nobody gets its place by naming it. */
export const guestKey = (socket, p) => clean(p.clientId, 64).replace(/^([ag]:)+/, '') || socket.id;
export function identity(socket, p) {
  const { account } = socket.data, profile = account ? null : readSession(p.session), guest = guestKey(socket, p);
  const key = account ? `a:${account.id}` : profile ? `g:${profile.sub}` : guest; // signed-in people keep their roles on any device
  return {
    id: socket.id, clientId: key, pid: publicId(key), name: decent(profile?.name || p.name, 24) || account?.username || 'Guest', ...(account ? { account: account.id, user: account.username } : {}),
    photo: profile?.photo || '', face: cleanFace(p.face), verified: !!profile, joined: Date.now(), status: 'listening', stopped: null, files: [],
    ...(p.packed ? { packed: true } : {}), // this browser can unpack (see shared/parcel.js)
  };
}
/** Someone who was here as a guest comes back with an account: what was theirs stays theirs. */
function takeOver(r, from, to) {
  if (from === to || ![r.ownerClientId, r.hostClientId, ...r.members, ...r.bans].includes(from)) return;
  if (r.ownerClientId === from) r.ownerClientId = to;
  if (r.hostClientId === from) r.hostClientId = to;
  if (r.plan?.owner === publicId(from)) r.plan.owner = publicId(to);
  if (r.banNames[publicId(from)]) r.banNames = { ...r.banNames, [publicId(to)]: r.banNames[publicId(from)] };
  for (const k of ['coHosts', 'muted', 'bans', 'members']) r[k] = [...new Set(r[k].map(c => (c === from ? to : c)))];
}

// The host left: give them time to come back (phones drop out for a moment), then pass control on.
// The music doesn't depend on this; it's only about who can press the buttons.
export function scheduleHandOver(room) {
  if (room.timers.host || waiting(room)) return; // before a party starts, its host doesn't need to be here
  room.hostAwaySince ||= Date.now();
  room.timers.host = setTimeout(() => exclusive(room, async () => {
    delete room.timers.host;
    if (rooms.get(room.code) !== room) return;
    const users = await allUsers(room);
    if (!users.length || users.some(u => u.clientId === room.hostClientId)) return;
    const next = users.find(u => u.clientId === room.ownerClientId) || users.find(u => room.coHosts.includes(u.clientId)) || users.sort((a, b) => a.joined - b.joined)[0];
    room.hostClientId = next.clientId;
    room.hostName = next.name;
    if (!accountsOn && /^a:/.test(room.ownerClientId || '')) room.ownerClientId = next.clientId; // started with an account, and there are none any more
    room.hostAwaySince = null;
    systemMsg(room, `${next.name} is now the host`);
    touch(room);
    net.io.to(next.id).emit('pass', { code: room.code, pass: makePass(room.code, next.clientId, roleOf(room, next.clientId)) });
    broadcast(room, 'host', 'meta', 'people');
  }).catch(e => log.error('hand_over', e)), Math.max(1000, room.hostAwaySince + HOST_GRACE_MS - Date.now()));
}

/** Storage was out of reach (or full) for a while: agree with the other copies again, and tell everyone what they missed. People
 *  on other copies too: theirs may have been back sooner, before what was said here got there. */
export async function makeUp(room) {
  room.apart = false;
  try {
    for (const u of room.users.values()) await store.setPresence(room.code, u);
    await agree(room);
    if (room.apart || rooms.get(room.code) !== room) return; // it takes nothing yet after all, or the room was ended meanwhile
    if (room.users.size) { arm(room); ensureClock(room); }
    const users = await allUsers(room);
    net.io.to(room.code).emit('room:sync', { state: await wholeRoom(room, 'sync', { users, packed: users.every(u => u.packed) }), messages: room.messages.slice(-60), unsaid: room.unsaid });
  } catch (e) { room.apart = true; log.warn('make_up', { message: e.message }); }
}
/** The connection to storage was lost, and it's back. */
export async function resync() {
  const busy = [...rooms.values()].filter(r => r.users.size);
  log.info('storage_back', { rooms: busy.length });
  await store.beat().catch(() => {});
  for (let i = 0; i < busy.length; i += 20) await Promise.all(busy.slice(i, i + 20).map(makeUp));
}

/** Every 15 seconds: notices people who vanished (or came back) with another server copy, and forgets rooms nobody here uses. */
export async function sweep() {
  let refused = false;
  for (const room of rooms.values()) try {
    if (room.apart && !refused) { await exclusive(room, () => {}); refused = room.alone; } // does storage take things again? Then they make up. One try is enough to know
    if (!room.users.size) {
      if (store.enabled && !room.timers.forget && Date.now() - room.usedAt > EMPTY_KEEP_MS) forget(room);
      continue;
    }
    if (!store.enabled) continue;
    await refresh(room);
    if (!room.apart && !await store.inUse(room.code, room.rev).catch(() => true)) await agree(room); // storage was full and dropped it: save it again
    if (rooms.get(room.code) !== room) continue; // no: it was ended (see sendHome)
    const users = await allUsers(room), now = users.map(u => u.id).sort().join();
    const changed = room.lastUsers !== undefined && room.lastUsers !== now;
    room.lastUsers = now;
    if (!room.timers.host && !users.some(u => u.clientId === room.hostClientId)) {
      await exclusive(room, () => { const first = !room.hostAwaySince; scheduleHandOver(room); if (first) touch(room); });
    }
    if (changed) broadcast(room, 'users', 'people', 'meta');
    if (room.screen) await checkScreen(room);
  } catch (e) { log.warn('sweep', { message: e.message }); }
}

/** The connection is gone, but maybe not the person: phones change networks all day. They keep their place for a few
 *  seconds, shown as reconnecting. If they're back in time, nobody hears about it. */
export async function dropped(socket) {
  const room = rooms.get(socket.data.room), user = room?.users.get(socket.id);
  if (!user || !config.dropMs) return leaveRoom(socket, { lost: true });
  user.dropped = Date.now();
  room.timers[`drop:${socket.id}`] = setTimeout(() => leaveRoom(socket, { lost: true }).catch(e => log.error('leave', e)), config.dropMs);
  await store.setPresence(room.code, user).catch(() => {});
  await refresh(room);
  broadcast(room, 'users', 'people');
}
/** Clears away someone's old connection because the same person is back on a new one. */
async function replace(room, old, id) {
  clearTimeout(room.timers[`drop:${old.id}`]);
  delete room.timers[`drop:${old.id}`];
  room.users.delete(old.id);
  await store.removePresence(room.code, old.id).catch(() => {});
  saving.left(room, old, old.dropped || moment(room));
  room.voice = room.voice.filter(v => v !== old.id);
  swapPhone(room, old.id, id);
  swapSpeaker(room, old.id, id);
  if (room.sharerId === old.id) { room.sharerId = null; net.io.to(room.code).emit('screen:stopped', { sharerId: old.id }); }
  net.io.to(room.screen ? [room.code, room.screen.id] : room.code).emit('user:left', { id: old.id }); // closes voice and screen links to it
}

/** `lost`: they didn't go, their connection did. */
export async function leaveRoom(socket, { quiet = false, lost = false } = {}) {
  const { code } = socket.data;
  const room = rooms.get(code);
  socket.data.room = null;
  socket.data.code = null;
  if (!room) return;
  socket.leave(code);
  const at = moment(room), user = room.users.get(socket.id);
  clearTimeout(room.timers[`drop:${socket.id}`]);
  delete room.timers[`drop:${socket.id}`];
  if (!user) return; // already replaced by a newer connection
  room.users.delete(socket.id);
  await store.removePresence(code, socket.id).catch(() => {});
  net.io.to(room.screen ? [code, room.screen.id] : code).emit('user:left', { id: socket.id }); // (a phone that shows its screen stops sending it to them)
  await exclusive(room, () => left(room, socket, user, { quiet, lost, at }));
}
/** An empty room stays in memory for a while. Without storage, a planned party stays until its evening is over. */
function keepAwhile(room) {
  clearTimeout(room.timers.forget);
  const keep = store.enabled || !partyOn(room.plan) ? EMPTY_KEEP_MS : Math.min(2 ** 31 - 1, room.plan.at - Date.now() + EMPTY_KEEP_MS);
  room.timers.forget = setTimeout(safely('forget', () => { if (!room.users.size) { if (!store.enabled && partyOn(room.plan)) keepAwhile(room); else forget(room); } }), Math.max(EMPTY_KEEP_MS, keep));
}
async function left(room, socket, user, { quiet, lost, at }) {
  const { code } = room;
  if (room.sharerId === socket.id) {
    room.sharerId = null;
    net.io.to(code).emit('screen:stopped', { sharerId: socket.id });
  }
  room.voice = room.voice.filter(id => id !== socket.id);
  const wasLoud = room.loud?.phones.includes(socket.id);
  swapPhone(room, socket.id);
  swapSpeaker(room, socket.id);
  room.skipVotes.delete(user?.clientId);
  const users = await allUsers(room), gone = user && !users.some(u => u.clientId === user.clientId);
  saving.left(room, user, at);
  if (gone && !lost) takeScreenAlong(room, user.clientId);
  if (gone && !quiet) systemMsg(room, `${user.name} left`, 'leave');
  if (!users.length) {
    if (gameOn(room)) endGame(room, true);
    // Keep the music's clock running a little while: whoever dropped out may be about to reconnect.
    room.emptySince = Date.now();
    touch(room);
    arm(room);
    keepAwhile(room);
    screenAlone(room);
    return;
  }
  if (!users.some(u => u.clientId === room.hostClientId)) scheduleHandOver(room);
  touch(room);
  broadcast(room, 'users', 'people', 'meta', ...(wasLoud ? ['loud'] : []));
}

/** What somebody hasn't read yet. A few more than that, in case the last ones reached them in another order. */
const unread = (messages, seen) => { const i = seen ? messages.findLastIndex(m => m.id === seen) : -1; return i < 0 ? messages : messages.slice(Math.max(0, i - 10)); };
async function enter(socket, r, user, cb, { quiet = false, resume = null, was = '', known = [], seen = '' } = {}) {
  const before = await allUsers(r);
  const already = before.some(u => u.clientId === user.clientId);
  // The same person, back after losing signal (or after their server copy died): their old self shouldn't linger in the list.
  for (const old of before) if (old.clientId === user.clientId && old.id !== socket.id && (old.dropped || old.id === was) && !net.io.sockets.sockets.has(old.id)) await replace(r, old, socket.id);
  // Everyone was on a server copy that died: the music has been playing to nobody since then.
  if (!before.length && !r.emptySince && r.media) r.emptySince = await store.diedAt(r.code).catch(() => 0) || (Date.now() - r.lastActive > 15 * 60000 ? r.lastActive : null);
  if (!rooms.has(r.code)) rooms.set(r.code, r); // it was about to be forgotten
  socket.join(r.code);
  socket.data.code = r.code;
  socket.data.room = r.code;
  user.came = moment(r); // tells this visit from earlier ones
  r.users.set(socket.id, user);
  await store.setPresence(r.code, user).catch(() => {});
  for (const t of ['forget', 'screen']) { clearTimeout(r.timers[t]); delete r.timers[t]; }
  if (!r.members.includes(user.clientId)) r.members.push(user.clientId);
  if (r.members.length > 500) r.members.splice(0, r.members.length - 500);

  if (r.emptySince) {
    // First one back: bring the timeline up to date, then pick the music up again.
    const away = Date.now() - r.emptySince;
    settle(r);
    r.emptySince = null;
    if (resume && canControl(r, user.clientId)) adopt(r, resume);
    else if (r.parked) { r.playing = true; r.at = Date.now() + LEAD_RESUME_MS; }
    r.parked = false;
    if (away > 3600 * 1000) r.stats = freshStats(); // a new session
  }
  if (r.plan?.owner === user.pid) { // whoever planned the party, in a room that was set up again from its link
    r.ownerClientId ||= user.clientId;
    if (!r.hostClientId) { r.hostClientId = user.clientId; r.hostName = user.name; }
  }
  if (r.media) { const n = await store.reactions(r.code, r.media.id).catch(() => null); if (n) r.songReactions = n; }
  const users = await allUsers(r);
  r.stats.peak = Math.max(r.stats.peak, peopleIn(users));
  wasHere(r, user);
  if (user.clientId === r.hostClientId) {
    clearTimeout(r.timers.host); delete r.timers.host; r.hostAwaySince = null;
    r.hostName = user.name;
  } else if (!users.some(u => u.clientId === r.hostClientId)) scheduleHandOver(r);
  else r.hostAwaySince = null;
  if (user.clientId === r.ownerClientId && socket.data.blocks) r.blocked = socket.data.blocks;
  tidy(r);
  saving.entered(r, user);
  met(r, user);
  if (!quiet && !already) systemMsg(r, `${user.name} joined`, 'join');
  touch(r);
  arm(r);
  ensureClock(r);
  topUp(r);
  armPlan(r);
  broadcast(r, 'users', 'people', 'meta', 'play', ...(r.loud ? ['loud'] : []));
  count('joins');
  cb({ ok: true, you: socket.id, pid: user.pid, pass: makePass(r.code, user.clientId, roleOf(r, user.clientId)), state: await wholeRoom(r, 'enter', { users, packed: !!user.packed, known }), messages: unread(r.messages, seen) });
}

/** A phone that kept playing while everyone was cut off knows best where the music is. */
function adopt(room, { id, position, playing }) {
  const list = [room.media, ...room.queue, ...room.auto].filter(Boolean);
  const i = list.findIndex(m => m.id === id);
  if (i < 0 || !Number.isFinite(Number(position))) { if (room.parked) { room.playing = true; room.at = Date.now() + LEAD_RESUME_MS; } return; }
  if (i > 0) {
    const gone = new Set(list.slice(0, i).map(m => m.id));
    room.media = list[i];
    room.queue = room.queue.filter(q => !gone.has(q.id) && q.id !== id);
    room.auto = room.auto.filter(q => !gone.has(q.id) && q.id !== id);
  }
  if (room.plan) room.plan.started = true;
  room.position = Math.max(0, Number(position));
  room.at = Date.now();
  room.playing = playing !== false;
}

/** Gives someone back their place and the role they hold a genuine pass for, in a room that was set up again. Only the first
 *  time they're back: after that, what the hosts decide counts, not an old pass. */
function regainRole(r, user, role) {
  if (r.members.includes(user.clientId)) return;
  r.members.push(user.clientId); // so a locked room still knows them
  if (role === 'owner' && !r.ownerClientId) r.ownerClientId = user.clientId;
  if (['owner', 'host'].includes(role) && !r.hostClientId) { r.hostClientId = user.clientId; r.hostName = user.name; }
  if (role === 'cohost' && !r.coHosts.includes(user.clientId)) r.coHosts.push(user.clientId);
}
const rebuiltArt = art => anyCover(art) || (/^https:\/\//.test(art || '') || (config.fakeMusic && String(art).startsWith(config.fakeMusic)) ? String(art).slice(0, 1000) : '');
/** A server without storage forgets its rooms when it restarts, and storage can be lost too. The phones still know the room,
 *  so the first person back can set it up again. */
function rebuild(code, user, s, party = null) {
  const r = newRoom(code, null);
  r.rebuilt = true;
  const item = t => {
    const link = t?.src === 'link' ? readLink(t.url).track : null;
    if (link) return makeItem({ ...link, title: clean(t.title, 200) || link.title, duration: Number(t.duration) || 0 }, { name: decent(t.by, 24), pid: clean(t.byPid, 12) }, { id: Number(t.id) || undefined });
    if (!['audius', 'radio', 'youtube', 'jamendo', 'file', 'copy'].includes(t?.src) || typeof t.url !== 'string') return null;
    const ok = ['file', 'copy'].includes(t.src) || /^https:\/\//.test(t.url) || (config.fakeMusic && t.url.startsWith(config.fakeMusic));
    if (!ok) return null;
    const said = ['file', 'copy'].includes(t.src) ? decent : clean; // titles of people's own files were typed by them
    return makeItem({
      src: t.src, ref: clean(t.ref, 64), type: t.type === 'youtube' ? 'youtube' : t.src === 'copy' ? 'video' : 'audio', bg: t.src !== 'youtube', live: !!t.live, title: said(t.title, 200), author: said(t.author, 100),
      duration: Math.max(0, Math.min(86400, Number(t.duration) || 0)), art: rebuiltArt(t.art), artBig: rebuiltArt(t.artBig || t.art), url: t.url.slice(0, 1000),
      alt: [], page: '', genre: '', videoId: /^[\w-]{11}$/.test(t.videoId || '') ? t.videoId : undefined, size: Number(t.size) || undefined, mime: clean(t.mime, 30) || undefined, want: wantOf(t.want),
    }, { name: decent(t.by, 24), pid: clean(t.byPid, 12) }, { id: Number(t.id) || undefined, auto: !!t.auto });
  };
  r.name = decent(s.name, 40) || 'OneMeet';
  r.autoName = false;
  if (party) {
    r.plan = { ...party.plan, started: Date.now() > party.plan.at };
    for (const c of Array.isArray(s.coming) ? s.coming.slice(0, 300) : []) if (/^[\w-]{12}$/.test(c?.pid)) r.plan.coming[c.pid] = { name: decent(c.name, 24), face: cleanFace(c.face) };
  }
  if (THEMES.includes(s.theme)) r.theme = s.theme;
  applySettings(r, s.settings || {});
  r.media = s.media && !s.media.hidden ? item(s.media) : null;
  r.queue = (Array.isArray(s.queue) ? s.queue.slice(0, 200) : []).map(item).filter(Boolean);
  r.auto = (Array.isArray(s.auto) ? s.auto.slice(0, 4) : []).map(item).filter(Boolean);
  nameCovers(r, [r.media, ...r.queue, ...r.auto].filter(Boolean));
  r.playing = !!(r.media && s.playing);
  r.position = Math.max(0, Number(s.position) || 0);
  r.at = Date.now();
  rooms.set(code, r);
  return r;
}

export function applySettings(r, p) {
  const opened = p.public === true && !r.settings.public;
  for (const k of ['locked', 'approval', 'public', 'autoplay', 'turns']) if (typeof p[k] === 'boolean') r.settings[k] = p[k];
  if (['any', 'audio'].includes(p.source)) r.settings.source = p.source;
  if (['off', 'one', 'all'].includes(p.repeat)) r.settings.repeat = p.repeat;
  if (p.description !== undefined) r.settings.description = decent(p.description, 140);
  if (p.capacity !== undefined) r.settings.capacity = Math.max(2, Math.min(config.maxPeople, Math.round(Number(p.capacity)) || 50));
  if (p.perms && typeof p.perms === 'object') for (const [k, allowed] of Object.entries(PERMS)) if (allowed.includes(p.perms[k])) r.settings.perms[k] = p.perms[k];
  if (opened) for (const k of AMONG_FRIENDS) if (!p.perms?.[k]) r.settings.perms[k] = 'hosts';
}

/** Who was there is part of the picture at the end. */
const MOST_PEOPLE = 60;
function wasHere(room, user) {
  const { who } = room.stats;
  if (who[user.pid] || Object.keys(who).length < MOST_PEOPLE) who[user.pid] = [user.name, user.face];
}
/** The night in numbers and names. `played` is in the order it was heard; the last ones, when it was a long night. */
export async function recapOf(room) {
  const s = room.stats;
  const played = Object.values(s.songs), songs = [...played].sort((a, b) => b.plays - a.plays);
  const top = o => Object.entries(o || {}).sort((a, b) => b[1] - a[1]);
  const reactions = top(s.reactions);
  return {
    room: room.name, code: room.code, minutes: Math.max(1, Math.round((Date.now() - s.since) / 60000)), songs: s.plays,
    topSong: songs[0] ? { title: songs[0].title, author: songs[0].author || '', art: songs[0].art || '' } : null, topSongs: songs.slice(0, 5).map(x => ({ title: x.title, author: x.author || '' })),
    played: played.slice(-40).map(x => [x.title, x.author || '']), who: Object.entries(s.who).map(([pid, [name, face]]) => ({ pid, name, face })),
    messages: s.messages, people: Math.max(s.peak, peopleIn(await allUsers(room))), topReaction: reactions[0]?.[0] || null, reactionCount: reactions.reduce((n, r) => n + r[1], 0),
    moment: bestMoment(room), champion: top(s.winners)[0]?.[0] || null, topDj: top(s.djs)[0]?.[0] || null,
  };
}

export async function preview(code, party = null) {
  const r = rooms.get(code) || await store.loadRoom(code).catch(() => null);
  if (!r) { // lost, but its link can bring it back
    const p = readParty(code, party);
    if (!p || await store.wasEnded(code).catch(() => false)) return null;
    return { ...outsideView({ ...newRoom(code, null), name: p.name, hostName: p.host, plan: p.plan }, 0), locked: false, full: false, game: false };
  }
  const users = rooms.has(code) ? await allUsers(r) : await store.getPresence(code).catch(() => []) || [];
  const view = outsideView(r, peopleIn(users)), art = view.now && r.media.art;
  if (art && !view.now.art) view.now.art = (await findCovers(r, [art]))[art] || '';
  // How it looks in there: the colours people have picked, and not who they are.
  const lights = [...new Map(users.map(u => [u.clientId, HEARTS[lookOf(u)]])).values()].slice(0, 4);
  return { ...view, lights, locked: !!r.settings.locked, full: peopleIn(users) >= (r.settings.capacity || 50), game: gameOn(r) };
}

/** Ends a room for everyone in it. They take the picture of it with them. */
export async function endRoom(r, by) {
  const { code } = r, recap = await recapOf(r).catch(() => null);
  net.io.to(code).emit('room:ended', { by, recap });
  screenOver(r);
  saving.ended(r);
  forget(r);
  await store.deleteRoom(code).catch(() => {});
  if (store.enabled) net.io.serverSideEmit('room:ended', code);
  net.io.in(code).socketsLeave(code);
}
/** It was ended on another server copy, and the news of it got lost on the way here. */
export function sendHome(r) {
  net.io.local.to(r.code).emit('room:ended', { by: 'The host' });
  screenOver(r);
  forget(r);
  store.deleteRoom(r.code).catch(() => {}); // with what this copy has saved about it since
  net.io.local.in(r.code).socketsLeave(r.code);
}

/** Nobody waits for it: the room is there already, and the song comes as soon as it's been found. */
const firstSong = (...of) => { breakSilence(...of).catch(e => log.warn('first_song', { message: e.message })); };

/** For events that work outside a room: runs the handler and always answers. */
export const answering = (socket, { ack }) => (event, handler) => socket.on(event, async (p, cb) => {
  let answer = { ok: false };
  try { await handler(p, a => { answer = a; }); } catch (e) { log.error(event, e); answer = { ok: false, error: 'Something went wrong. Try again.', ref: asking.getStore()?.ref }; }
  ack(cb)(answer);
});
export function register(on, socket, ctx) {
  const { ip } = ctx, wrap = answering(socket, ctx);

  wrap('room:create', async (p, reply) => {
    if (accountsOn && !socket.data.account) return reply({ ...NEEDS_ACCOUNT, error: 'Sign in to start a room.' });
    if (!await allowCreateHere(ip) || (accountsOn && !await allowCreate(socket.data.account.id))) return reply({ ok: false, reason: 'slow_down', error: 'You’ve started a lot of rooms. Wait a few minutes and try again.' });
    if (rooms.size >= config.maxRooms) return reply({ ok: false, error: 'OneMeet is very busy right now. Try again in a few minutes.' });
    if (socket.data.room) await leaveRoom(socket);
    const user = identity(socket, p);
    const r = newRoom(await newCode(), user);
    if (clean(p.roomName, 40)) { r.name = decent(p.roomName, 40); r.autoName = false; }
    applySettings(r, { public: p.privacy === 'public', source: p.source });
    if (p.plan) {
      r.plan = newPlan(p.plan, user);
      if (!r.plan) return reply({ ok: false, error: 'Pick a time in the next 60 days.' });
      count('parties_planned');
    }
    rooms.set(r.code, r);
    count('rooms_created');
    await exclusive(r, () => enter(socket, r, user, reply));
    if (p.opening) firstSong(r, user, p.song, { starting: true });
  });

  wrap('room:join', async (p, reply) => {
    const code = clean(p.code, 6).toUpperCase();
    if (!CODE.test(code)) return reply({ ok: false, reason: 'bad_code', error: 'Room codes have 6 letters and numbers.' });
    if (accountsOn && !socket.data.account) return reply(NEEDS_ACCOUNT);
    const back = p.restore || null; // coming back after a dropped connection
    if (!await allowJoin(ip)) return reply({ ok: false, reason: 'slow_down', error: 'Too many tries. Wait a minute and try again.' });
    const user = identity(socket, p);
    let r = await getRoom(code);
    // Only someone who was really in the room can bring it back (their pass proves it).
    const pass = back ? readPass(back.pass, code, user.clientId) : null;
    if (!r && back && (pass || !secretLasts) && !await store.wasEnded(code).catch(() => false)) {
      if (typeof back.name !== 'string') return reply({ ok: false, reason: 'lost', error: 'Room not found. It may have ended.' }); // "tell me about it"
      r = rooms.get(code) || rebuild(code, user, back, readParty(code, p.party)); // a whole crowd may be coming back at this moment
    }
    if (!r) r = await findRoom(code, p.party);
    if (!r) return reply({ ok: false, reason: 'not_found', error: 'Room not found. It may have ended, or the code is wrong.' });
    r.usedAt = Date.now();
    if (socket.data.room) await leaveRoom(socket, { quiet: socket.data.room === code });
    await exclusive(r, async () => {
      if (r.rebuilt && pass) regainRole(r, user, pass);
      if (user.account) takeOver(r, guestKey(socket, p), user.clientId);
      if (r.bans.includes(user.clientId)) return reply({ ok: false, reason: 'banned', error: 'You were removed from this room.' });
      if (user.user && r.blocked.includes(user.user.toLowerCase())) return reply({ ok: false, reason: 'banned', error: 'You can’t join this room.' });
      if (r.settings.locked && !r.members.includes(user.clientId)) return reply({ ok: false, reason: 'locked', error: 'This room is locked. Ask the host to unlock it.' });
      const here = await allUsers(r), others = new Set(here.map(u => u.clientId).filter(c => c !== user.clientId));
      if (others.size >= r.settings.capacity && !canControl(r, user.clientId)) return reply({ ok: false, reason: 'full', error: 'This room is full right now. Try again later.' });
      const known = back?.known?.slice(0, 1000) || [];
      // `any`: they never picked a light, so they get one that nobody here has. (Their other phone is them, too.)
      if (p.any && !user.photo) user.face = here.find(u => u.clientId === user.clientId)?.face || freeLight(user.face, here.map(u => HEARTS[lookOf(u)]));
      await enter(socket, r, user, reply, { quiet: !!back, resume: back?.now || null, was: clean(back?.was, 40), known, seen: clean(back?.seen, 40) });
    });
    if (p.opening && !back && r.users.has(socket.id)) firstSong(r, user, p.song);
  });

  wrap('room:leave', async (p, reply) => { await leaveRoom(socket); reply({ ok: true }); });

  // What's behind an invite link, before joining.
  wrap('room:peek', async (p, reply) => {
    const code = clean(p.code, 6).toUpperCase();
    if (!CODE.test(code) || !await allowJoin(ip)) return reply({ ok: false });
    const v = await preview(code, p.party);
    reply(v ? { ok: true, exists: true, ...v } : { ok: true, exists: false });
  });

  wrap('rooms:live', async (p, reply) => reply({ ok: true, rooms: await liveRooms() }));

  // A browser noticed that it missed something (see shared/parcel.js).
  on('room:state', async (r, p, reply, user) => { count('catch_ups'); reply({ ok: true, state: await wholeRoom(r, 'sync', { packed: !!user.packed }) }); }, { own: true });

  on('room:settings', async (r, p, reply, user) => {
    if (clean(p.name, 40) && decent(p.name, 40) !== r.name) { r.name = decent(p.name, 40); r.autoName = false; }
    if (THEMES.includes(p.theme)) r.theme = p.theme;
    applySettings(r, p);
    const { gone, quiet } = r.settings.source === 'audio' ? onlyPocket(r) : {};
    touch(r); arm(r); topUp(r);
    broadcast(r, 'settings', 'meta', 'queue');
    reply({ ok: true, gone: gone || undefined });
    if (quiet) firstSong(r, user);
  }, { control: true });

  on('room:end', async (r, p, reply, user) => {
    if (roleOf(r, user.clientId) !== 'owner') return reply({ ok: false, error: 'Only the person who started the room can end it.' });
    await endRoom(r, user.name);
    reply({ ok: true });
  });

  on('room:recap', async (r, p, reply) => reply({ ok: true, recap: await recapOf(r) }));

  // Change your name or face without leaving.
  on('me:update', async (r, p, reply, user) => {
    if (p.name !== undefined && (user.account || !user.verified)) user.name = decent(p.name, 24) || user.name;
    if (p.face !== undefined) user.face = cleanFace(p.face);
    wasHere(r, user);
    if (user.clientId === r.hostClientId) r.hostName = user.name;
    if (r.autoName && user.clientId === r.ownerClientId) r.name = defaultName(user.name);
    touch(r);
    await store.setPresence(r.code, user).catch(() => {});
    broadcast(r, 'users', 'people', 'meta');
    reply({ ok: true, name: user.name, face: user.face });
  });
}

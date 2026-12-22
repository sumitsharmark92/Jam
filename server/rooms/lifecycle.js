// Rooms from start to finish: create, join, leave, previews, settings, ending, host hand-over and recaps.
import * as store from '../store.js';
import { config } from '../config.js';
import { makePass, readPass, readSession, secretLasts } from '../auth.js';
import { clean, publicId } from '../text.js';
import { windowLimit } from '../limits.js';
import { log, count } from '../log.js';
import { LEAD_RESUME_MS } from '../../shared/timeline.js';
import {
  rooms, net, PERMS, THEMES, EMPTY_KEEP_MS, agree, allUsers, canControl, defaultName, exclusive, forget, freshStats, gameOn, getRoom, newCode, newRoom, peopleIn, refresh, roleOf, touch,
} from './model.js';
import { HOST_GRACE_MS, broadcast, outsideView, stateMessage, systemMsg } from './state.js';
import { arm, makeItem, settle, topUp } from './playback.js';
import { endGame, ensureClock } from './game.js';
import { bestMoment } from './pins.js';
import { swapPhone } from './loud.js';
import { swapSpeaker } from './show.js';
import { armPlan, findRoom, newPlan, partyOn, readLink as readParty, waiting } from './plan.js';
import { readLink } from '../sources/index.js';

const allowCreate = windowLimit(12, 10 * 60 * 1000);
export const allowJoin = windowLimit(40, 60 * 1000); // joins and previews: stops people guessing codes
const CODE = /^[A-Z2-9]{6}$/;

/** A single emoji for the round picture people wear in the room (some are several characters joined together). */
// eslint-disable-next-line no-misleading-character-class
export const cleanFace = f => (typeof f === 'string' && f.length <= 11 && /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\u200d\ufe0f\u{1f3fb}-\u{1f3ff}]*$/u.test(f) ? f : '');

export function identity(socket, p) {
  const profile = readSession(p.session);
  const key = profile ? `g:${profile.sub}` : clean(p.clientId, 64) || socket.id; // signed-in people keep their roles on any device
  return {
    id: socket.id, clientId: key, pid: publicId(key), name: clean(profile?.name || p.name, 24) || 'Guest',
    photo: profile?.photo || '', face: cleanFace(p.face), verified: !!profile, joined: Date.now(), status: 'listening', stopped: null, files: [],
  };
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
    room.hostAwaySince = null;
    systemMsg(room, `${next.name} is now the host`);
    touch(room);
    net.io.to(next.id).emit('pass', { code: room.code, pass: makePass(room.code, next.clientId, roleOf(room, next.clientId)) });
    broadcast(room, 'host', 'meta', 'people');
  }).catch(e => log.error('hand_over', e)), Math.max(1000, room.hostAwaySince + HOST_GRACE_MS - Date.now()));
}

/** Storage was out of reach for a while: agree with the other copies again, and tell the people here what they missed. */
export async function resync() {
  const busy = [...rooms.values()].filter(r => r.users.size);
  log.info('storage_back', { rooms: busy.length });
  await store.beat().catch(() => {});
  for (let i = 0; i < busy.length; i += 20) {
    await Promise.all(busy.slice(i, i + 20).map(async room => {
      for (const u of room.users.values()) await store.setPresence(room.code, u);
      await agree(room);
      arm(room); ensureClock(room);
      net.io.local.to(room.code).emit('room:sync', { state: await stateMessage(room, 'sync'), messages: room.messages.slice(-60) });
    })).catch(e => log.warn('resync', { message: e.message }));
  }
}

/** Every 15 seconds: notices people who vanished (or came back) with another server copy, and forgets rooms nobody here uses. */
export async function sweep() {
  for (const room of rooms.values()) {
    if (!room.users.size) {
      if (store.enabled && !room.timers.forget && Date.now() - room.usedAt > EMPTY_KEEP_MS) forget(room);
      continue;
    }
    if (!store.enabled) continue;
    await refresh(room);
    const users = await allUsers(room), now = users.map(u => u.id).sort().join();
    const changed = room.lastUsers !== undefined && room.lastUsers !== now;
    room.lastUsers = now;
    if (!room.timers.host && !users.some(u => u.clientId === room.hostClientId)) {
      await exclusive(room, () => { const first = !room.hostAwaySince; scheduleHandOver(room); if (first) touch(room); });
    }
    if (changed) broadcast(room, 'users', 'people', 'meta');
  }
}

/** The connection is gone, but maybe not the person: phones change networks all day. They keep their place for a few
 *  seconds, shown as reconnecting. If they're back in time, nobody hears about it. */
export async function dropped(socket) {
  const room = rooms.get(socket.data.room), user = room?.users.get(socket.id);
  if (!user || !config.dropMs) return leaveRoom(socket);
  user.dropped = Date.now();
  room.timers[`drop:${socket.id}`] = setTimeout(() => leaveRoom(socket).catch(e => log.error('leave', e)), config.dropMs);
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
  room.voice = room.voice.filter(v => v !== old.id);
  swapPhone(room, old.id, id);
  swapSpeaker(room, old.id, id);
  if (room.sharerId === old.id) { room.sharerId = null; room.shareMode = null; net.io.to(room.code).emit('screen:stopped', { sharerId: old.id }); }
  net.io.to(room.code).emit('user:left', { id: old.id }); // closes voice and screen links to it
}

export async function leaveRoom(socket, { quiet = false } = {}) {
  const { code } = socket.data;
  const room = rooms.get(code);
  socket.data.room = null;
  socket.data.code = null;
  if (!room) return;
  socket.leave(code);
  const user = room.users.get(socket.id);
  clearTimeout(room.timers[`drop:${socket.id}`]);
  delete room.timers[`drop:${socket.id}`];
  if (!user) return; // already replaced by a newer connection
  room.users.delete(socket.id);
  await store.removePresence(code, socket.id).catch(() => {});
  net.io.to(code).emit('user:left', { id: socket.id });
  await exclusive(room, () => left(room, socket, user, quiet));
}
/** An empty room stays in memory for a while. Without storage, a planned party stays until its evening is over. */
function keepAwhile(room) {
  clearTimeout(room.timers.forget);
  const keep = store.enabled || !partyOn(room.plan) ? EMPTY_KEEP_MS : Math.min(2 ** 31 - 1, room.plan.at - Date.now() + EMPTY_KEEP_MS);
  room.timers.forget = setTimeout(() => { if (!room.users.size) { if (!store.enabled && partyOn(room.plan)) keepAwhile(room); else forget(room); } }, Math.max(EMPTY_KEEP_MS, keep));
}
async function left(room, socket, user, quiet) {
  const { code } = room;
  if (room.sharerId === socket.id) {
    room.sharerId = null; room.shareMode = null;
    net.io.to(code).emit('screen:stopped', { sharerId: socket.id });
  }
  room.voice = room.voice.filter(id => id !== socket.id);
  const wasLoud = room.loud?.phones.includes(socket.id);
  swapPhone(room, socket.id);
  swapSpeaker(room, socket.id);
  room.skipVotes.delete(user?.clientId);
  const users = await allUsers(room);
  if (user && !quiet && !users.some(u => u.clientId === user.clientId)) systemMsg(room, `${user.name} left`, 'leave');
  if (!users.length) {
    if (gameOn(room)) endGame(room, true);
    // Keep the music's clock running a little while: whoever dropped out may be about to reconnect.
    room.emptySince = Date.now();
    touch(room);
    arm(room);
    keepAwhile(room);
    return;
  }
  if (!users.some(u => u.clientId === room.hostClientId)) scheduleHandOver(room);
  touch(room);
  broadcast(room, 'users', 'people', 'meta', ...(wasLoud ? ['loud'] : []));
}

async function enter(socket, r, user, cb, { quiet = false, resume = null, was = '' } = {}) {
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
  r.users.set(socket.id, user);
  await store.setPresence(r.code, user).catch(() => {});
  clearTimeout(r.timers.forget); delete r.timers.forget;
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
  if (user.clientId === r.hostClientId) {
    clearTimeout(r.timers.host); delete r.timers.host; r.hostAwaySince = null;
    r.hostName = user.name;
  } else if (!users.some(u => u.clientId === r.hostClientId)) scheduleHandOver(r);
  else r.hostAwaySince = null;
  if (!quiet && !already) systemMsg(r, `${user.name} joined`, 'join');
  touch(r);
  arm(r);
  ensureClock(r);
  topUp(r);
  armPlan(r);
  broadcast(r, 'users', 'people', 'meta', 'play', ...(r.loud ? ['loud'] : []));
  count('joins');
  cb({ ok: true, you: socket.id, pid: user.pid, pass: makePass(r.code, user.clientId, roleOf(r, user.clientId)), state: await stateMessage(r, 'enter', undefined, users), messages: r.messages });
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

/** Gives someone back the role they hold a genuine pass for, in a room that was rebuilt after a restart. */
function regainRole(r, user, role) {
  if (role === 'owner' && !r.ownerClientId) r.ownerClientId = user.clientId;
  if (['owner', 'host'].includes(role) && !r.hostClientId) { r.hostClientId = user.clientId; r.hostName = user.name; }
  if (role === 'cohost' && !r.coHosts.includes(user.clientId)) r.coHosts.push(user.clientId);
}
/** Without shared storage a restart forgets rooms, so the first person back can rebuild theirs. */
function rebuild(code, user, s, party = null) {
  const r = newRoom(code, null);
  r.rebuilt = true;
  const item = t => {
    const link = t?.src === 'link' ? readLink(t.url).track : null;
    if (link) return makeItem({ ...link, title: clean(t.title, 200) || link.title, duration: Number(t.duration) || 0 }, { name: clean(t.by, 24), pid: clean(t.byPid, 12) }, { id: Number(t.id) || undefined });
    if (!['audius', 'radio', 'youtube', 'jamendo', 'file', 'copy'].includes(t?.src) || typeof t.url !== 'string') return null;
    const ok = ['file', 'copy'].includes(t.src) || /^https:\/\//.test(t.url) || (config.fakeMusic && t.url.startsWith(config.fakeMusic));
    if (!ok) return null;
    return makeItem({
      src: t.src, ref: clean(t.ref, 64), type: t.type === 'youtube' ? 'youtube' : t.src === 'copy' ? 'video' : 'audio', bg: t.src !== 'youtube', live: !!t.live, title: clean(t.title, 200), author: clean(t.author, 100),
      duration: Math.max(0, Math.min(86400, Number(t.duration) || 0)), art: String(t.art || '').slice(0, 30000), artBig: String(t.artBig || t.art || '').slice(0, 30000), url: t.url.slice(0, 1000),
      alt: [], page: '', genre: '', videoId: /^[\w-]{11}$/.test(t.videoId || '') ? t.videoId : undefined, size: Number(t.size) || undefined, mime: clean(t.mime, 30) || undefined,
    }, { name: clean(t.by, 24), pid: clean(t.byPid, 12) }, { id: Number(t.id) || undefined, auto: !!t.auto });
  };
  r.name = clean(s.name, 40) || 'JamRoom';
  r.autoName = false;
  if (party) {
    r.plan = { ...party.plan, started: Date.now() > party.plan.at };
    for (const c of Array.isArray(s.coming) ? s.coming.slice(0, 300) : []) if (/^[\w-]{12}$/.test(c?.pid)) r.plan.coming[c.pid] = { name: clean(c.name, 24), face: cleanFace(c.face) };
  }
  if (THEMES.includes(s.theme)) r.theme = s.theme;
  applySettings(r, s.settings || {});
  r.media = s.media && !s.media.hidden ? item(s.media) : null;
  r.queue = (Array.isArray(s.queue) ? s.queue.slice(0, 200) : []).map(item).filter(Boolean);
  r.auto = (Array.isArray(s.auto) ? s.auto.slice(0, 4) : []).map(item).filter(Boolean);
  r.playing = !!(r.media && s.playing);
  r.position = Math.max(0, Number(s.position) || 0);
  r.at = Date.now();
  rooms.set(code, r);
  return r;
}

export function applySettings(r, p) {
  for (const k of ['locked', 'approval', 'public', 'autoplay', 'turns']) if (typeof p[k] === 'boolean') r.settings[k] = p[k];
  if (['any', 'audio'].includes(p.source)) r.settings.source = p.source;
  if (['off', 'one', 'all'].includes(p.repeat)) r.settings.repeat = p.repeat;
  if (p.description !== undefined) r.settings.description = clean(p.description, 140);
  if (p.capacity !== undefined) r.settings.capacity = Math.max(2, Math.min(config.maxPeople, Math.round(Number(p.capacity)) || 50));
  if (p.perms && typeof p.perms === 'object') for (const [k, allowed] of Object.entries(PERMS)) if (allowed.includes(p.perms[k])) r.settings.perms[k] = p.perms[k];
}

export async function recapOf(room) {
  const s = room.stats;
  const songs = Object.values(s.songs).sort((a, b) => b.plays - a.plays);
  const top = o => Object.entries(o || {}).sort((a, b) => b[1] - a[1]);
  const reactions = top(s.reactions);
  return {
    room: room.name, code: room.code, minutes: Math.max(1, Math.round((Date.now() - s.since) / 60000)), songs: s.plays,
    topSong: songs[0] ? { title: songs[0].title, author: songs[0].author || '', art: songs[0].art || '' } : null, topSongs: songs.slice(0, 5).map(x => ({ title: x.title, author: x.author || '' })),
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
  return { ...outsideView(r, peopleIn(users)), locked: !!r.settings.locked, full: peopleIn(users) >= (r.settings.capacity || 50), game: gameOn(r) };
}

/** For events that work outside a room: runs the handler and always answers. */
export const answering = (socket, { ack }) => (event, handler) => socket.on(event, async (p, cb) => {
  if (typeof p === 'function') { cb = p; p = {}; }
  let answer = { ok: false };
  try { await handler(p && typeof p === 'object' ? p : {}, a => { answer = a; }); } catch (e) { log.error(event, e); answer = { ok: false, error: 'Something went wrong. Try again.' }; }
  ack(cb)(answer);
});
export function register(on, socket, ctx) {
  const { ip } = ctx, wrap = answering(socket, ctx);

  wrap('room:create', async (p, reply) => {
    if (!allowCreate(ip)) return reply({ ok: false, reason: 'slow_down', error: 'You’ve started a lot of rooms. Wait a few minutes and try again.' });
    if (rooms.size >= config.maxRooms) return reply({ ok: false, error: 'JamRoom is very busy right now. Try again in a few minutes.' });
    if (socket.data.room) await leaveRoom(socket);
    const user = identity(socket, p);
    const r = newRoom(await newCode(), user);
    if (clean(p.roomName, 40)) { r.name = clean(p.roomName, 40); r.autoName = false; }
    applySettings(r, { public: p.privacy === 'public', source: p.source });
    if (p.plan) {
      r.plan = newPlan(p.plan, user);
      if (!r.plan) return reply({ ok: false, error: 'Pick a time in the next 60 days.' });
      count('parties_planned');
    }
    rooms.set(r.code, r);
    count('rooms_created');
    await exclusive(r, () => enter(socket, r, user, reply));
  });

  wrap('room:join', async (p, reply) => {
    const code = clean(p.code, 6).toUpperCase();
    if (!CODE.test(code)) return reply({ ok: false, reason: 'bad_code', error: 'Room codes have 6 letters and numbers.' });
    const back = p.restore && typeof p.restore === 'object' ? p.restore : null; // coming back after a dropped connection
    if (!allowJoin(ip)) return reply({ ok: false, reason: 'slow_down', error: 'Too many tries. Wait a minute and try again.' });
    const user = identity(socket, p);
    let r = await getRoom(code);
    // Only someone who was really in the room can bring it back (their pass proves it).
    const pass = back ? readPass(back.pass, code, user.clientId) : null;
    if (!r && back && !store.enabled && typeof back.name === 'string' && (pass || !secretLasts)) r = rebuild(code, user, back, readParty(code, p.party));
    if (r?.rebuilt && pass) regainRole(r, user, pass);
    if (!r) r = await findRoom(code, p.party);
    if (!r) return reply({ ok: false, reason: 'not_found', error: 'Room not found. It may have ended, or the code is wrong.' });
    r.usedAt = Date.now();
    if (socket.data.room) await leaveRoom(socket, { quiet: socket.data.room === code });
    await exclusive(r, async () => {
      if (r.bans.includes(user.clientId)) return reply({ ok: false, reason: 'banned', error: 'You were removed from this room.' });
      if (r.settings.locked && !r.members.includes(user.clientId)) return reply({ ok: false, reason: 'locked', error: 'This room is locked. Ask the host to unlock it.' });
      const others = new Set((await allUsers(r)).map(u => u.clientId).filter(c => c !== user.clientId));
      if (others.size >= r.settings.capacity && !canControl(r, user.clientId)) return reply({ ok: false, reason: 'full', error: 'This room is full right now. Try again later.' });
      await enter(socket, r, user, reply, { quiet: !!back, resume: back?.now || null, was: clean(back?.was, 40) });
    });
  });

  wrap('room:leave', async (p, reply) => { await leaveRoom(socket); reply({ ok: true }); });

  // What's behind an invite link, before joining.
  wrap('room:peek', async (p, reply) => {
    const code = clean(p.code, 6).toUpperCase();
    if (!CODE.test(code) || !allowJoin(ip)) return reply({ ok: false });
    const v = await preview(code, p.party);
    reply(v ? { ok: true, exists: true, ...v } : { ok: true, exists: false });
  });

  wrap('rooms:live', async (p, reply) => {
    const remote = await store.publicRooms().catch(() => null);
    const list = remote || [...rooms.values()].filter(r => r.settings.public && r.users.size).sort((a, b) => b.lastActive - a.lastActive).slice(0, 12)
      .map(room => ({ room, people: peopleIn([...room.users.values()]) }));
    reply({ ok: true, rooms: list.map(({ room, people }) => outsideView(room, people)) });
  });

  on('room:settings', async (r, p, reply) => {
    if (clean(p.name, 40) && clean(p.name, 40) !== r.name) { r.name = clean(p.name, 40); r.autoName = false; }
    if (THEMES.includes(p.theme)) r.theme = p.theme;
    applySettings(r, p);
    if (r.settings.source === 'audio') { r.auto = r.auto.filter(a => a.bg); }
    touch(r); arm(r); topUp(r);
    broadcast(r, 'settings', 'meta', 'queue');
    reply({ ok: true });
  }, { control: true });

  on('room:end', async (r, p, reply, user) => {
    if (roleOf(r, user.clientId) !== 'owner') return reply({ ok: false, error: 'Only the person who started the room can end it.' });
    net.io.to(r.code).emit('room:ended', { by: user.name });
    const { code } = r;
    forget(r);
    store.noteEnded(code);
    await store.deleteRoom(code).catch(() => {});
    if (store.enabled) net.io.serverSideEmit('room:ended', code);
    net.io.in(code).socketsLeave(code);
    reply({ ok: true });
  });

  on('room:recap', async (r, p, reply) => reply({ ok: true, recap: await recapOf(r) }));

  // Change your name or face without leaving.
  on('me:update', async (r, p, reply, user) => {
    if (!user.verified && p.name !== undefined) user.name = clean(p.name, 24) || user.name;
    if (p.face !== undefined) user.face = cleanFace(p.face);
    if (user.clientId === r.hostClientId) r.hostName = user.name;
    if (r.autoName && user.clientId === r.ownerClientId) r.name = defaultName(user.name);
    touch(r);
    await store.setPresence(r.code, user).catch(() => {});
    broadcast(r, 'users', 'people', 'meta');
    reply({ ok: true, name: user.name, face: user.face });
  });
}

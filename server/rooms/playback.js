// Playback. The server keeps the time: it starts songs, moves to the next one when a song ends, and
// keeps going whatever happens to anyone's phone. People give commands; nobody's device is the clock.
import * as store from '../store.js';
import * as sources from '../sources/index.js';
import { reportPlay } from '../sources/radio.js';
import { clean, decent } from '../text.js';
import { log, count } from '../log.js';
import { LEAD_NEW_MS, LEAD_RESUME_MS, endsAt, positionAt, project } from '../../shared/timeline.js';
import { lacks, phonesOf } from '../../shared/phones.js';
import { net, rooms, allUsers, canControl, can, exclusive, gameOn, hooks, newItemId, peopleIn, tally, touch, PERM_ERRORS } from './model.js';
import { broadcast, systemMsg } from './state.js';
import { groupPicks } from './taste.js';
import * as saving from '../saving.js';

/** After everyone has gone, the music plays on this long, so a short signal drop changes nothing. */
export const EMPTY_PLAY_MS = 2 * 60 * 1000;
const AUTO_SONGS = 4;
const MOST_SONGS = 400; // that a room's statistics remember. One that never empties would grow for ever

/** Turns a source's track into an item in this room. */
export function makeItem(track, by = null, extra = {}) {
  return { ...track, key: `${track.src}:${track.ref}`, id: newItemId(), by: by?.name || '', byPid: by?.pid || '', votes: [], addedAt: Date.now(), ...extra };
}

/** What a song was looked for as, when it was found for a name on somebody's list. If it's the wrong one, it can be swapped. */
export const wantOf = w => (w?.title ? { title: decent(w.title, 160), author: decent(w.author, 100) } : undefined);

function noteStart(room, item) {
  room.skipVotes = new Set();
  room.songReactions = {};
  room.reports = null;
  if (item.hidden) return;
  room.history = [{ ...item, votes: [], pinned: false }, ...room.history.filter(h => h.key !== item.key)].slice(0, 40);
  const s = room.stats.songs[item.key] || { title: item.title, author: item.author || '', art: item.art || '', plays: 0 };
  s.plays++;
  delete room.stats.songs[item.key]; // to the end of the list: the one that was played longest ago comes first
  room.stats.songs[item.key] = s;
  const known = Object.keys(room.stats.songs);
  if (known.length > MOST_SONGS) delete room.stats.songs[known[0]];
  room.stats.plays++;
  if (item.by && !item.auto) tally(room.stats.djs, item.by);
  count('songs_started');
  if (item.src === 'radio') reportPlay(item.ref);
  saving.played(room, item);
}

/** It was the wrong song: as if it had never been on. */
function takeBack(room, item) {
  const { songs, djs } = room.stats, s = songs[item.key];
  room.history = room.history.filter(h => h.key !== item.key);
  if (s && --s.plays < 1) delete songs[item.key];
  room.stats.plays = Math.max(0, room.stats.plays - 1);
  if (item.by && !item.auto && djs[item.by] > 0) djs[item.by]--;
}
/** Another song in the place of this one: it keeps its turn, its votes and the name of whoever added it. */
export function swapSong(room, old, track, by = '') {
  const item = makeItem(track, null, { by: old.by, byPid: old.byPid, votes: old.votes, pinned: old.pinned, addedAt: old.addedAt, want: old.want || wantOf(old) });
  if (room.media === old) { takeBack(room, old); return startMedia(room, item, by); }
  for (const k of ['queue', 'pending']) room[k] = room[k].map(q => (q === old ? item : q));
  touch(room);
  broadcast(room, 'queue', 'queue');
}

export function startMedia(room, item, by = '', { at = Date.now() + LEAD_NEW_MS } = {}) {
  if (room.plan) room.plan.started = true; // a host started the music before the party's time
  item.pinned = false;
  room.media = item;
  room.position = 0;
  room.at = at;
  room.playing = true;
  room.parked = false;
  noteStart(room, item);
  touch(room);
  arm(room);
  broadcast(room, 'media', 'play', 'queue', 'history', 'meta', 'pins');
  systemMsg(room, by ? `${by} played ${item.title}` : `Now playing: ${item.title}`, 'now');
  topUp(room);
}

/** Next in line: people's songs, then autoplay. Returns false when there's nothing left. */
export function playNext(room, by = '', { again = true } = {}) {
  if (again && room.settings.repeat === 'all' && room.media && !room.media.auto) room.queue.push({ ...room.media, votes: [], pinned: false });
  const next = room.queue.shift() || room.auto.shift();
  if (!next) return false;
  startMedia(room, next, by);
  return true;
}
/** A Pocket room keeps only what plays with the phone locked. Everything else goes, also a video that's on right now: once the
 *  phones are locked it would stop, and nothing could follow it. `quiet`: music was on, and nothing else waits. */
export function onlyPocket(room) {
  const was = room.queue.length + room.pending.length, { playing } = room;
  for (const k of ['queue', 'pending', 'auto']) room[k] = room[k].filter(t => t.bg);
  const gone = was - room.queue.length - room.pending.length;
  if (!room.media || room.media.bg || gameOn(room)) return { gone, quiet: false };
  const next = room.queue.shift() || room.auto.shift();
  if (next) startMedia(room, next); else { room.media = null; room.skipVotes = new Set(); }
  if (!next || !playing) Object.assign(room, { playing: false, position: 0, at: Date.now() }); // (what was paused stays paused)
  touch(room); arm(room);
  broadcast(room, 'pocket', 'play', 'meta', 'queue', 'history');
  return { gone, quiet: !next && playing };
}
/** Before moving on: if nothing is waiting, find autoplay picks first (that takes a lookup, so it's outside the room's turn). */
const haveNext = async room => { if (room.settings.autoplay && !room.queue.length && !room.auto.length && room.settings.repeat === 'off') await topUp(room); };

export function stopAt(room, position) {
  room.playing = false;
  room.position = position;
  room.at = Date.now();
  room.skipVotes = new Set();
  touch(room);
  arm(room);
  broadcast(room, 'ended', 'play', 'meta', 'queue');
}

/** Brings the timeline up to date: songs that should have started by now, or parking an empty room. */
export function settle(room, now = Date.now()) {
  if (!room.playing || !room.media || gameOn(room)) return false;
  const parkAt = room.emptySince ? room.emptySince + EMPTY_PLAY_MS : Infinity;
  const r = project(room, room, Math.min(now, parkAt), room.settings.repeat);
  let changed = r.started.length > 0 || r.finished;
  if (changed) {
    Object.assign(room, r.play, { queue: r.queue, auto: r.auto });
    for (const item of r.started) noteStart(room, item);
  }
  if (now >= parkAt) {
    room.position = positionAt(room, parkAt);
    room.at = now;
    room.parked = room.playing;
    room.playing = false;
    changed = true;
  }
  return changed;
}

// ---------- the end-of-song timer ----------
export function arm(room) {
  clearTimeout(room.timers.end);
  if (!room.playing || !room.media || gameOn(room)) return;
  const end = Math.min(endsAt(room), room.emptySince ? room.emptySince + EMPTY_PLAY_MS : Infinity);
  if (end === Infinity) return;
  const { id } = room.media, { at } = room;
  room.timers.end = setTimeout(() => onEnd(room, id, at), Math.max(0, Math.min(2 ** 31 - 1, end - Date.now())));
}
async function onEnd(room, id, at) {
  if (rooms.get(room.code) !== room) return;
  try {
    await haveNext(room);
    // Every server copy with people in this room gets here. The first one moves the room on; the others see that it has.
    await exclusive(room, () => {
      if (room.media?.id !== id || room.at !== at) return arm(room);
      const before = room.media;
      if (settle(room)) {
        touch(room);
        broadcast(room, 'next', 'play', 'queue', 'history', 'meta', 'pins');
        if (room.media !== before && room.playing) systemMsg(room, `Now playing: ${room.media.title}`, 'now');
        topUp(room);
      }
      arm(room);
    });
  } catch (e) { log.error('advance', e); room.timers.end = setTimeout(() => onEnd(room, id, at), 2000); }
}

// ---------- autoplay: picks are chosen early, so phones can load them and know what's next ----------
const wantsPicks = room => room.settings.autoplay && room.media && room.media.src !== 'copy' && !room.media.live && !room.media.hidden && room.settings.repeat === 'off';
/** `again`: someone's likes just came in, so picks nobody asked for make way (not the one phones are about to start). */
export async function topUp(room, { again = false } = {}) {
  const m = room.media;
  if (!wantsPicks(room)) {
    if (room.auto.length) await exclusive(room, () => { if (!wantsPicks(room) && room.auto.length) { room.auto = []; touch(room); broadcast(room, 'queue', 'queue'); } });
    return;
  }
  if (again && room.autoBusy) await room.autoBusy;
  const soon = () => !room.queue.length && endsAt(room) - Date.now() < 15000;
  if (room.auto.length >= 2 && !(again && !soon()) || room.autoBusy) return room.autoBusy || undefined;
  room.autoBusy = (async () => {
    try {
      const bgOnly = room.settings.source === 'audio';
      const [list, group] = await Promise.all([sources.similar(m, { bgOnly }), groupPicks(room, 6).then(g => g.picks).catch(() => [])]);
      if (rooms.get(room.code) !== room) return;
      await exclusive(room, () => {
        if (!wantsPicks(room)) return;
        const old = room.auto;
        if (again && !soon()) room.auto = [];
        else if (room.auto.length >= 2) return; // another copy found some meanwhile
        const used = new Set([m.key, room.media.key, ...room.queue.map(q => q.key), ...room.auto.map(q => q.key), ...room.history.slice(0, 30).map(h => h.key)]);
        const fresh = list.filter(t => !used.has(`${t.src}:${t.ref}`) && (!bgOnly || t.bg));
        // What the people here like comes first, then songs that follow the current one well.
        const ours = group.filter(t => !used.has(`${t.src}:${t.ref}`) && (!bgOnly || t.bg)).slice(0, Math.max(0, 2 - room.auto.length));
        const taken = new Set(ours.map(t => t.ref));
        const pick = fresh.filter(t => !taken.has(t.ref)).slice(0, 12).sort(() => Math.random() - 0.5).slice(0, AUTO_SONGS - room.auto.length - ours.length);
        if (!pick.length && !ours.length) { room.auto = old; return; }
        for (const { fans, near, ...t } of ours) room.auto.push(makeItem(t, null, { auto: true, group: fans.length + near.length > 1 }));
        room.auto.push(...pick.map(t => makeItem(t, null, { auto: true })));
        touch(room);
        broadcast(room, 'queue', 'queue');
      });
    } catch (e) { log.warn('autoplay', { message: e.message }); } finally { room.autoBusy = false; }
  })();
  return room.autoBusy;
}

hooks.tastes = room => { topUp(room, { again: true }); };

// ---------- commands ----------
export function register(on) {
  const player = { perm: 'play', noGame: true };
  /** Everybody else hears who it was: the music stopped, and it's nobody's phone that's broken. */
  const tell = (r, user, did) => { if (r.users.size > 1 || store.enabled) net.io.to(r.code).except(user.id).emit('player:by', { name: user.name, pid: user.pid, did }); };

  on('player:play', async (r, p, reply) => {
    if (!r.media) return reply({ ok: false });
    if (r.playing) return reply({ ok: true });
    // At the very end of a finished song, play means: start it again.
    if (r.media.duration && r.position >= r.media.duration - 0.5) r.position = 0;
    r.playing = true; r.parked = false; r.at = Date.now() + LEAD_RESUME_MS;
    touch(r); arm(r); broadcast(r, 'play', 'play'); topUp(r); reply({ ok: true });
  }, player);

  on('player:pause', async (r, p, reply, user) => {
    if (!r.media) return reply({ ok: false });
    if (r.playing) { tell(r, user, 'pause'); r.position = positionAt(r, Date.now()); r.playing = false; r.at = Date.now(); touch(r); arm(r); broadcast(r, 'pause', 'play'); }
    reply({ ok: true });
  }, player);

  on('player:seek', async (r, p, reply) => {
    const to = Number(p.position);
    if (!r.media || r.media.live || !Number.isFinite(to)) return reply({ ok: false });
    r.position = Math.max(0, r.media.duration ? Math.min(to, r.media.duration - 1) : to);
    r.at = Date.now() + (r.playing ? LEAD_RESUME_MS : 0);
    touch(r); arm(r); broadcast(r, 'seek', 'play'); reply({ ok: true });
  }, player);

  on('media:next', async (r, p, reply, user) => {
    await haveNext(r);
    await exclusive(r, () => {
      const last = !!r.media;
      if (!playNext(r, user.name)) return reply({ ok: false, error: 'The queue is empty. Add a song first.' });
      if (last) tell(r, user, 'next');
      reply({ ok: true });
    });
  }, { ...player, own: true });

  on('media:prev', async (r, p, reply, user) => {
    // Like every player: early in a song go back one, otherwise restart it.
    if (r.media && !r.media.live && positionAt(r, Date.now()) > 5) {
      r.position = 0; r.at = Date.now() + LEAD_RESUME_MS; r.playing = true;
      touch(r); arm(r); broadcast(r, 'seek', 'play');
      return reply({ ok: true });
    }
    const prev = r.history.find(h => h.key !== r.media?.key && (h.bg || r.settings.source !== 'audio'));
    if (!prev) return reply({ ok: false, error: 'No earlier song in this room yet.' });
    startMedia(r, { ...prev, id: newItemId(), votes: [], by: user.name, byPid: user.pid, auto: false }, user.name);
    reply({ ok: true });
  }, player);

  // Anyone can vote to skip; half the room skips the song.
  on('media:voteSkip', async (r, p, reply, user) => {
    if (!r.media || gameOn(r)) return reply({ ok: false });
    if (!can(r, user.clientId, 'skip')) return reply({ ok: false, error: PERM_ERRORS.skip });
    const { id } = r.media;
    const needed = Math.max(1, Math.ceil(peopleIn(await allUsers(r)) / 2));
    if (r.skipVotes.size + 1 >= needed) await haveNext(r);
    await exclusive(r, () => {
      if (r.media?.id !== id) return reply({ ok: true, voted: false }); // the song changed on its own
      if (r.skipVotes.has(user.clientId)) r.skipVotes.delete(user.clientId); else r.skipVotes.add(user.clientId);
      const voted = r.skipVotes.has(user.clientId);
      touch(r);
      if (r.skipVotes.size >= needed) {
        systemMsg(r, 'The room voted to skip');
        if (!playNext(r)) stopAt(r, r.media.duration || positionAt(r, Date.now()));
      } else broadcast(r, 'skip', 'meta');
      reply({ ok: true, voted });
    });
  }, { own: true });

  // Browsers report a song's real length once it has loaded: exact ends make exact starts.
  // One person's word is enough only if they're a host; otherwise two people have to agree.
  on('media:info', async (r, p, reply, user) => {
    const d = Number(p.duration), m = r.media;
    if (!m || p.id !== m.id || m.live || m.hidden || m.src === 'copy' || !(d >= 1 && d < 86400)) return reply({ ok: false }); // (everyone's copy of a film is a little different)
    if (m.duration && Math.abs(m.duration - d) < 0.06) return reply({ ok: true });
    r.reports = r.reports?.id === m.id ? r.reports : { id: m.id, by: new Map() };
    r.reports.by.set(user.clientId, d);
    const agree = [...r.reports.by.values()].filter(x => Math.abs(x - d) < 0.5).length;
    const close = !m.duration || Math.abs(m.duration - d) < 5; // a big difference means a broken download
    const users = await allUsers(r);
    if (!close || !(canControl(r, user.clientId) || agree >= 2 || peopleIn(users) === 1)) return reply({ ok: true, waiting: true });
    m.duration = d;
    touch(r); arm(r); broadcast(r, 'info', 'play'); reply({ ok: true });
  });

  /** A song from somebody's phone that nobody here has, and whoever brought it has gone: it can't ever play. */
  const lost = (item, users) => item?.src === 'file' && !users.some(u => u.pid === item.byPid || u.files?.includes(item.ref));
  /** Why a song was skipped, in one sentence, with the phones that don't have it by name. */
  const whySkipped = (m, playing, more) => {
    const without = m.src === 'file' ? playing.filter(u => !u.files?.includes(m.ref)) : [];
    if (!without.length) return `“${m.title}” couldn’t play, so it was skipped`;
    if (without.length === playing.length) return `“${m.title}”${more ? ` and ${more} more ${more === 1 ? 'song' : 'songs'}` : ''} ${more ? 'aren’t' : 'isn’t'} on any phone here, so ${more ? 'they were' : 'it was'} skipped`;
    const names = [...new Map(without.map(u => [u.clientId, u.name])).values()];
    return `${phonesOf(names)} ${lacks(names)} “${m.title}”, so it was skipped`;
  };

  // A song that won't play for most of the room is skipped, whoever is host. If it's only one phone, the others keep it.
  on('media:failed', async (r, p, reply, user) => {
    const m = r.media;
    if (!m || p.id !== m.id || m.src === 'copy' || gameOn(r)) return reply({ ok: false });
    r.failed = r.failed?.id === m.id ? r.failed : { id: m.id, by: new Set() };
    r.failed.by.add(user.clientId);
    reply({ ok: true });
    const failed = await store.tally(r.code, `failed:${m.id}`, user.clientId).catch(() => null) ?? r.failed.by.size;
    const users = await allUsers(r), playing = users.filter(u => u.status !== 'remote' && !u.dropped);
    if (failed <= peopleIn(playing) / 2) return;
    log.info('song_skipped', { src: m.src, why: clean(p.why, 40) });
    await haveNext(r);
    await exclusive(r, () => {
      if (r.media?.id !== m.id || gameOn(r)) return;
      count('songs_failed');
      const gone = lost(m, users), before = r.queue.length;
      while (gone && lost(r.queue[0], users)) r.queue.shift(); // the next ones went with the same phone: no silence for each of them
      const text = whySkipped(m, playing, before - r.queue.length);
      systemMsg(r, text);
      net.io.to(r.code).emit('player:by', { did: 'skipped', text });
      if (playNext(r, '', { again: !gone })) return;
      if (gone) r.media = null; // (it would stand there as if it could be played)
      stopAt(r, 0);
    });
  }, { own: true });
}

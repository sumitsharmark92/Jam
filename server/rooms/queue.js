// Adding songs and the queue: play now, play next, votes, take turns, approvals, playlists.
import * as sources from '../sources/index.js';
import { decent } from '../text.js';
import { takeTurns } from '../../shared/timeline.js';
import { can, canControl, exclusive, gameOn, touch, PERM_ERRORS } from './model.js';
import { broadcast, systemMsg } from './state.js';
import { makeItem, startMedia, swapSong, topUp, wantOf } from './playback.js';
import { waiting } from './plan.js';
import { anyCover, nameCovers } from './covers.js';

const MAX_QUEUE = 200;
const MAX_PER_PERSON = 15;
const MAX_FILE = 80 * 1024 * 1024;

/** Song from someone's own device. The file itself never touches the server: friends' browsers fetch it
 *  from the person who added it. Only its name, length and a tiny cover are kept here (the cover apart, see covers.js). */
function fileTrack(p) {
  const ref = String(p.ref || '');
  if (!/^[a-f0-9]{32}$/.test(ref)) return null;
  const size = Number(p.size), duration = Number(p.duration);
  if (!(size > 1000 && size <= MAX_FILE) || !(duration > 1 && duration < 6 * 3600)) return null;
  const art = anyCover(p.art);
  const mime = /^audio\/[\w.+-]{2,30}$/.test(p.mime || '') ? p.mime : 'audio/mpeg';
  return { src: 'file', ref, type: 'audio', bg: true, title: decent(p.title, 200) || 'Untitled', author: decent(p.author, 100), duration, size, mime, art, artBig: art, url: '', alt: [], page: '', genre: '' };
}

/** A film that everyone plays from their own copy. Only its name and length are known here, so friends can find theirs. */
function copyTrack(p) {
  const ref = String(p.ref || ''), duration = Number(p.duration);
  if (!/^[a-f0-9]{32}$/.test(ref) || !(duration > 5 && duration < 8 * 3600)) return null;
  return { src: 'copy', ref, type: 'video', bg: true, title: decent(p.title, 120) || 'A film', author: '', duration, art: '', artBig: '', url: '', alt: [], page: '', genre: '' };
}

const POCKET = { ok: false, reason: 'pocket', error: 'This is a Pocket room: only songs that play with the phone locked. YouTube needs the screen on.' };
const BUSY = Symbol('too many lookups');
const TOO_MANY = 'That’s a lot of songs at once. Wait a minute, then add the rest.';
/** The trusted version of what the browser asked to add: looked up again from the source when it can be. */
async function trusted(p) {
  if (!p || typeof p !== 'object') return null;
  if (p.src === 'file') return fileTrack(p);
  if (p.src === 'copy') return copyTrack(p);
  if (p.src === 'link') return sources.readLink(p.ref || p.url).track || null;
  if (!sources.KNOWN_SOURCES.includes(p.src)) return null;
  const t = await sources.track(p.src, String(p.ref || '')).catch(e => (e.busy ? BUSY : null)), want = wantOf(p.want);
  return t && t !== BUSY && want ? { ...t, want } : t;
}

/** One pasted link: a song, a playlist, or something we can only search for. */
async function fromLink(raw) {
  const link = sources.readLink(raw);
  if (link.error) return { error: link.error, page: link.page };
  if (link.track) return { tracks: [link.track] };
  if (link.lookup) { const t = await sources.track(...link.lookup).catch(e => (e.busy ? BUSY : null)); return t === BUSY ? { error: TOO_MANY } : t ? { tracks: [t] } : { error: 'Couldn’t open that link.' }; }
  if (link.audius) {
    const tracks = await sources.audiusLink(link.audius).catch(() => []);
    return tracks.length ? { tracks, list: tracks.length > 1 } : { error: 'Couldn’t find a song at that Audius link.' };
  }
  if (link.list) {
    if (!sources.status().youtube) return { error: 'Playlists need YouTube search, which isn’t set up on this server. Paste the songs one by one.' };
    const tracks = await sources.playlist(link.list).catch(() => null);
    return tracks?.length ? { tracks, list: true } : { error: 'Couldn’t open that playlist. Check that it’s public.' };
  }
  if (link.find) {
    const find = await sources.nameFromLink(link.find).catch(() => '');
    return { error: find ? `That service doesn’t let other apps play its songs. Searching for “${find}” here instead.` : 'That service doesn’t let other apps play its songs. Search for the song by name instead.', find };
  }
  return { error: 'Couldn’t open that link.' };
}

const seconds = n => (n === 1 ? '1 song' : `${n} songs`);
export function order(room) {
  if (!room.settings.turns) return;
  const pinned = room.queue.filter(q => q.pinned);
  room.queue = [...pinned, ...takeTurns(room.queue.filter(q => !q.pinned), room.media?.byPid)];
}
/** Pinned first, then most votes. Equal songs keep the order people put them in. */
function sortByVotes(room) {
  room.queue.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (room.settings.turns ? 0 : (b.votes?.length || 0) - (a.votes?.length || 0)));
}

export function register(on) {
  // { track } or { tracks } or { url }, with mode: 'now' or 'next' (whoever may play), or 'queue'.
  on('song:add', async (r, p, reply, user) => {
    const control = canControl(r, user.clientId);
    if (!can(r, user.clientId, 'add')) return reply({ ok: false, error: PERM_ERRORS.add });
    let tracks, list = false, error = 'Couldn’t add that song.';
    if (p.url) {
      const res = await fromLink(p.url);
      if (res.error) return reply({ ok: false, error: res.error, find: res.find || undefined, page: res.page });
      ({ tracks, list = false } = res);
    } else {
      const asked = (Array.isArray(p.tracks) ? p.tracks : [p.track]).slice(0, 50);
      list = asked.length > 1;
      tracks = [];
      for (let i = 0; i < asked.length && !tracks.includes(BUSY); i += 6) tracks.push(...await Promise.all(asked.slice(i, i + 6).map(trusted)));
      if (tracks.includes(BUSY)) error = TOO_MANY;
      else if (tracks.length) error = 'That song isn’t available any more.';
      tracks = tracks.filter(t => t && t !== BUSY);
    }
    if (!tracks.length) return reply({ ok: false, error });
    if (!r.settings.public) await nameCovers(r, tracks);

    await exclusive(r, () => {
      // Room rules: background-only rooms, and no personal files where strangers can join.
      if (r.settings.source === 'audio') {
        const ok = tracks.filter(t => t.bg);
        if (!ok.length) return reply(POCKET);
        tracks = ok;
      }
      if (r.settings.public && tracks.some(t => t.src === 'file')) {
        tracks = tracks.filter(t => t.src !== 'file');
        if (!tracks.length) return reply({ ok: false, error: 'Your own files can be played only in private rooms.' });
      }

      const mode = ['now', 'next'].includes(p.mode) && can(r, user.clientId, 'play') && (control || !r.settings.approval) ? p.mode : 'queue';
      const mine = [...r.queue, ...r.pending].filter(q => q.byPid === user.pid).length;
      const space = Math.min(MAX_QUEUE - r.queue.length - r.pending.length, control || can(r, user.clientId, 'play') ? MAX_QUEUE : MAX_PER_PERSON - mine);
      const have = new Set([...r.queue, ...r.pending].map(q => q.key));
      if (r.media && mode !== 'now' && (r.playing || r.media.live)) have.add(r.media.key);
      const fresh = [];
      for (const t of tracks) { const k = `${t.src}:${t.ref}`; if (!have.has(k)) { have.add(k); fresh.push(t); } }
      const dupes = tracks.length - fresh.length;
      if (mode === 'now' && !gameOn(r) && !waiting(r)) {
        // Playing a queued song now moves it up instead of adding it twice.
        const first = tracks[0], key = `${first.src}:${first.ref}`;
        r.queue = r.queue.filter(q => q.key !== key);
        const rest = fresh.filter(t => `${t.src}:${t.ref}` !== key).slice(0, Math.max(0, space));
        r.queue.unshift(...rest.map(t => makeItem(t, user)));
        startMedia(r, makeItem(first, user), user.name);
        return reply({ ok: true, started: true, added: 1 + rest.length, title: first.title });
      }
      if (!fresh.length) return reply({ ok: false, duplicate: true, error: list ? 'All of those songs are already in the queue.' : 'That song is already playing or in the queue.' });
      if (space <= 0) return reply({ ok: false, error: control || r.queue.length >= MAX_QUEUE ? `The queue is full (${MAX_QUEUE} songs).` : `You can have up to ${MAX_PER_PERSON} songs waiting at a time.` });
      const items = fresh.slice(0, space).map(t => makeItem(t, user));
      const added = items.length;
      const title = items[0].title;

      if (r.settings.approval && !control) {
        r.pending.push(...items);
        touch(r); broadcast(r, 'queue', 'queue');
        return reply({ ok: true, pending: true, added, title });
      }
      // Nothing on, or the last song has finished: start right away.
      const idle = !gameOn(r) && !r.reels && !waiting(r) && (!r.media || (!r.playing && !r.parked && r.media.duration && r.position >= r.media.duration - 1));
      const started = idle && (control || !r.media || r.settings.perms.skip === 'everyone');
      const first = started ? items.shift() : null;
      if (mode === 'next') { r.queue.forEach(q => { q.pinned = false; }); if (items[0]) items[0].pinned = true; r.queue.unshift(...items); }
      else r.queue.push(...items);
      order(r);
      if (first) startMedia(r, first, user.name);
      else { touch(r); broadcast(r, 'queue', 'queue'); }
      if (list && added > 1) systemMsg(r, `${user.name} added ${seconds(added)}`, 'add');
      reply({ ok: true, started, added, title, duplicates: dupes, skipped: fresh.length - added, waiting: waiting(r) || undefined });
    });
  }, { own: true });

  // It was found for a name on somebody's list, and it's the wrong one: another song takes its place, also while it's playing.
  on('queue:swap', async (r, p, reply, user) => {
    const t = await trusted({ ...p.track, want: null });
    if (!t || t === BUSY) return reply({ ok: false, error: t ? TOO_MANY : 'That song isn’t available any more.' });
    if (!r.settings.public) await nameCovers(r, [t]);
    await exclusive(r, () => {
      const old = [r.media, ...r.queue, ...r.pending].find(q => q?.id === p.id);
      if (!old || gameOn(r)) return reply({ ok: false, error: 'That song isn’t in the queue any more.' });
      if (old.byPid !== user.pid && !can(r, user.clientId, 'play')) return reply({ ok: false, error: 'You can swap only songs you added.' });
      if (r.settings.source === 'audio' && !t.bg) return reply(POCKET);
      if (r.settings.public && t.src === 'file') return reply({ ok: false, error: 'Your own files can be played only in private rooms.' });
      swapSong(r, old, t, user.name);
      reply({ ok: true, title: t.title, started: r.media?.key === `${t.src}:${t.ref}` });
    });
  }, { own: true });

  on('queue:vote', async (r, p, reply, user) => {
    const item = r.queue.find(q => q.id === p.id);
    if (!item) return reply({ ok: false });
    const i = item.votes.indexOf(user.pid);
    if (i >= 0) item.votes.splice(i, 1); else item.votes.push(user.pid);
    sortByVotes(r); touch(r); broadcast(r, 'queue', 'queue');
    reply({ ok: true, voted: i < 0 });
  });

  on('queue:move', async (r, p, reply, user) => {
    if (!can(r, user.clientId, 'reorder')) return reply({ ok: false, error: PERM_ERRORS.reorder });
    const from = r.queue.findIndex(q => q.id === p.id);
    if (from < 0) return reply({ ok: false, error: 'That song isn’t in the queue any more.' });
    const to = Math.max(0, Math.min(r.queue.length - 1, Math.round(Number(p.to))));
    if (!Number.isFinite(to)) return reply({ ok: false });
    r.queue.splice(to, 0, ...r.queue.splice(from, 1));
    r.queue.forEach((q, i) => { if (i > 0) q.pinned = false; }); // only the very top can be the pinned "plays next" one
    touch(r); broadcast(r, 'queue', 'queue');
    reply({ ok: true });
  });

  on('queue:pin', async (r, p, reply) => {
    const item = r.queue.find(q => q.id === p.id);
    if (!item) return reply({ ok: false });
    r.queue.forEach(q => { q.pinned = false; });
    item.pinned = true;
    r.queue = [item, ...r.queue.filter(q => q !== item)];
    touch(r); broadcast(r, 'queue', 'queue');
    reply({ ok: true });
  }, { perm: 'play' });

  // Play a song that's waiting (or an autoplay pick) right now.
  on('queue:play', async (r, p, reply, user) => {
    const list = r.queue.some(q => q.id === p.id) ? r.queue : r.auto;
    const i = list.findIndex(q => q.id === p.id);
    if (i < 0) return reply({ ok: false, error: 'That song isn’t in the queue any more.' });
    const [item] = list.splice(i, 1);
    startMedia(r, item, user.name);
    reply({ ok: true });
  }, { perm: 'play', noGame: true });

  // Keep an autoplay pick: it moves into the queue under your name.
  on('queue:keep', async (r, p, reply, user) => {
    if (!can(r, user.clientId, 'add')) return reply({ ok: false, error: PERM_ERRORS.add });
    const i = r.auto.findIndex(q => q.id === p.id);
    if (i < 0) return reply({ ok: false });
    const [item] = r.auto.splice(i, 1);
    r.queue.push({ ...item, auto: false, by: user.name, byPid: user.pid });
    order(r); touch(r); broadcast(r, 'queue', 'queue'); topUp(r);
    reply({ ok: true, title: item.title });
  });

  on('queue:remove', async (r, p, reply, user) => {
    const control = can(r, user.clientId, 'play');
    const item = [...r.queue, ...r.pending, ...(control ? r.auto : [])].find(q => q.id === p.id);
    if (!item) return reply({ ok: false });
    if (!control && item.byPid !== user.pid) return reply({ ok: false, error: 'You can remove only songs you added.' });
    for (const k of ['queue', 'pending', 'auto']) r[k] = r[k].filter(q => q.id !== p.id);
    touch(r); broadcast(r, 'queue', 'queue');
    if (item.auto) topUp(r);
    reply({ ok: true, item: { src: item.src, ref: item.ref }, title: item.title });
  });

  on('queue:clear', async (r, p, reply, user) => {
    const n = r.queue.length;
    r.queue = [];
    touch(r); broadcast(r, 'queue', 'queue');
    if (n) systemMsg(r, `${user.name} cleared the queue`);
    reply({ ok: true, removed: n });
  }, { control: true });

  on('queue:shuffle', async (r, p, reply) => {
    for (let i = r.queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r.queue[i], r.queue[j]] = [r.queue[j], r.queue[i]]; }
    r.queue.forEach(q => { q.pinned = false; });
    touch(r); broadcast(r, 'queue', 'queue');
    reply({ ok: true });
  }, { control: true });

  on('queue:approve', async (r, p, reply) => {
    const ids = new Set(p.all ? r.pending.map(q => q.id) : [p.id]);
    const picked = r.pending.filter(q => ids.has(q.id));
    r.pending = r.pending.filter(q => !ids.has(q.id));
    if (!p.reject) {
      const first = !r.media && !gameOn(r) && !waiting(r) ? picked.shift() : null;
      r.queue.push(...picked);
      order(r);
      if (first) { startMedia(r, first, first.by); return reply({ ok: true }); }
    }
    touch(r); broadcast(r, 'queue', 'queue');
    reply({ ok: true });
  }, { control: true });
}

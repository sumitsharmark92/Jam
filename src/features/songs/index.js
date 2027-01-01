// Song rows and cards, and what happens when you tap one.
//   Not in a room: starts one with that song. Alone: plays it now.
//   With friends and music on: adds it to the queue, so nobody's song gets cut off.
//   Whoever ends the silence in a room is taken there, to see it light up. Adding with + leaves you where you are.
// Sends: room:create, swap:open, search:for, playlist:new
import { $, btn, el, icon } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, alone, can, gameRunning, waiting } from '../../core/state.js';
import { go } from '../../core/views.js';
import { ask, reply } from '../../core/socket.js';
import { nameCovers } from '../../core/covers.js';
import { cover } from '../../ui/art.js';
import { openMenu } from '../../ui/menu.js';
import { toast } from '../../ui/toast.js';
import { fmt } from '../../utils/format.js';
import { forServer, keyOf, listed, ownFile, playsLocked, unknown } from '../../utils/media.js';
import { isPlaying, nowPlaying } from '../../engine/index.js';
import { isLiked, library, noMatch, toggleLike, addToPlaylist } from '../library/store.js';
import { songInSpotify } from '../../utils/spotify.js';
import { inSpotify, stepOut } from './spotify.js';
import { lookUp, whyNot } from './lookup.js';

const short = t => (t.length > 42 ? `${t.slice(0, 40)}…` : t);
export const silent = () => !isPlaying() || !nowPlaying();
/** In a room: may a song play right away, or would that cut off what friends are listening to? Then it waits its turn. */
export const atOnce = () => can('play') && !gameRunning() && !waiting() && (alone() || silent());
/** Sends up to 50 songs to the room. Covers of songs from this phone follow by themselves: all in one message would be too much. */
async function send(list, mode) {
  const quiet = mode === 'now' && silent(), { tracks, follow } = await nameCovers(list.slice(0, 50).map(forServer));
  const r = await ask('song:add', { ...(tracks.length === 1 ? { track: tracks[0] } : { tracks }), mode });
  if (r?.ok) follow();
  if (r?.started && quiet) go('room');
  return r;
}
/** Adds songs. mode: 'now', 'next' or 'queue'. Resolves true when it worked. */
export async function addSongs(songs, mode = 'queue', { this: exact = false } = {}) {
  let list = Array.isArray(songs) ? songs : [songs];
  if (!list.length) return false;
  if (S.offline) {
    const away = list.filter(t => !ownFile(t));
    list = list.filter(ownFile);
    if (away.length) toast(`${names(away)} ${away.length === 1 ? 'isn’t' : 'aren’t'} on this phone. Without internet, only songs on your phones can play.`, { ms: 7000 });
    if (!list.length) return false;
  }
  if (list.length > 50 || list.some(unknown)) return bringIn(list, mode, exact || list.length === 1);
  if (!S.roomCode) { startRoomWith(list); return true; }
  const r = await send(list, mode);
  if (!r?.ok) { toast(r?.error || 'Couldn’t add that song.'); return false; }
  const what = r.added > 1 ? `${r.added} songs` : `“${short(r.title)}”`;
  if (r.waiting && !r.pending) toast(`Added ${what} for the party`);
  else if (r.pending) toast(`Sent ${what} to the host to approve`);
  else if (r.started) { if (r.added > 1) toast(`Playing ${what}`); } else if (mode === 'next') toast(`${what} plays next`);
  else {
    const undo = list.length === 1 && can('play') && !gameRunning();
    toast(`Added ${what} to the queue`, undo ? { action: { label: 'Play now', run: () => { const q = S.room?.queue.find(x => keyOf(x) === keyOf(list[0])); if (q) ask('queue:play', { id: q.id }).then(reply); } } } : {});
  }
  return true;
}

// ---------- long lists, and songs known only by name ----------
// The first song that can be found starts. The others follow a few at a time, while the queue has room: a long playlist
// doesn't bury what friends add, and only songs somebody gets to hear are looked up.
const AHEAD = 6;
let feed = null; // { songs, code, missing: those without a match, videos: how many a Pocket room refused }
const called = t => `“${short(t.title)}”`;
const names = list => (list.length > 2 ? `${list.slice(0, 2).map(called).join(', ')} and ${list.length - 2} more` : list.map(called).join(' and '));
/** What doesn't play, and why. No song goes missing without a word. */
const leftOut = ({ missing, videos }) => [missing.length && `${names(missing)} ${missing.length === 1 ? 'has no match, so it was' : 'have no match, so they were'} left out.`,
  videos && `${videos === 1 ? 'One video was' : `${videos} videos were`} left out, because this is a Pocket room.`].filter(Boolean).join(' ');
/** `exact`: somebody tapped the first one, so no other song may play in its place. */
async function bringIn(list, mode, exact = false) {
  if (!S.roomCode) emit('room:joining'); // inside the tap: the music may start once the song is found
  const videos = exact || S.room?.settings.source !== 'audio' ? 0 : list.filter(t => !playsLocked(t)).length, rest = videos ? list.filter(playsLocked) : [...list], left = { missing: [], videos };
  if (rest.length && unknown(rest[0]) && !noMatch(rest[0])) toast(`Looking for ${called(rest[0])}…`, { ms: 12000 });
  let track = null, why = '';
  for (let asked = 0; rest.length && !track && asked < (exact ? 1 : 25);) {
    const t = rest.shift();
    if (exact || !noMatch(t)) asked++;
    ({ track = null, why = '' } = await lookUp(t));
    if (why === 'none') left.missing.push(t); else if (why) break;
  }
  if (!track && why === 'none' && (exact || list.length === 1)) { // then they choose what it should be
    $('#toast').classList.remove('show');
    emit('swap:open', { song: list[0], then: song => addSongs([song, ...rest], mode, { this: true }) });
    return false;
  }
  if (!track) { toast(why && why !== 'none' ? `${called(list[0])} ${whyNot[why]}.` : left.missing.length ? 'None of these songs has a match on Audius. Tap one to choose something else for it.' : leftOut(left), { ms: 7000 }); return false; }
  const start = async () => {
    const r = await send([track], mode);
    if (!r?.ok && !r?.duplicate) { toast(r?.error || 'Couldn’t add that song.'); return false; }
    const now = !r.ok ? r.error : r.started ? `Playing “${short(r.title)}”` : `Added “${short(r.title)}” to the queue`;
    if (rest.length) { feed = { songs: rest, code: S.roomCode, ...left }; toast(`${r.ok ? `${now}.` : now} ${rest.length === 1 ? 'One more follows' : `${rest.length} more follow`}.`); fill(); } else toast(leftOut(left) ? `${now}. ${leftOut(left)}` : now, leftOut(left) ? { ms: 7000 } : {});
    return true;
  };
  if (S.roomCode) return start();
  emit('room:create', { then: start, song: track });
  return true;
}
let filling = false;
async function fill() {
  if (filling) return;
  filling = true;
  try {
    while (feed && feed.code === S.roomCode && feed.songs.length && (S.room?.queue?.length || 0) < AHEAD) {
      const f = feed, t = f.songs[0], { track, why } = await lookUp(t);
      if (feed !== f || f.code !== S.roomCode) break;
      if (!track && why !== 'none') { toast(`${why === 'later' ? 'Audius isn’t answering right now' : 'No connection'}, so ${f.songs.length === 1 ? 'one song waits' : `${f.songs.length} songs wait`} in your playlist.`, { ms: 7000 }); feed = null; break; }
      f.songs.shift();
      if (!track) { f.missing.push(t); continue; }
      const r = await send([track], 'queue');
      if (r?.reason === 'pocket') f.videos++;
      else if (!r?.ok && !r?.duplicate) { if (!/up to|full/.test(r?.error || '')) feed = null; else f.songs.unshift(t); break; } // no room in the queue: later
      await new Promise(done => setTimeout(done, 250));
    }
    if (feed && !feed.songs.length) { const said = leftOut(feed); if (said) toast(said, { ms: 8000 }); feed = null; }
  } finally { filling = false; }
}
on('render', () => { if (feed) { if (feed.code !== S.roomCode) feed = null; else if ((S.room?.queue?.length || 0) < AHEAD / 2) fill(); } });
on('room:left', () => { feed = null; });
/** How many songs of a list still follow by themselves. */
export const following = () => (feed && feed.code === S.roomCode ? feed.songs.length : 0);
export const stopFollowing = () => { feed = null; emit('render'); };

function startRoomWith(list) {
  emit('room:create', { then: () => send(list, 'now').then(reply), song: list[0] });
}
/** A plain tap on a song. `rest` are the songs after it in the same list (or what gives them), queued behind it when it plays now. */
export function tapSong(t, after = []) {
  const rest = typeof after === 'function' ? after() : after;
  if (!S.roomCode) return [t, ...rest].some(unknown) ? addSongs([t, ...rest], 'now', { this: true }) : startRoomWith([t, ...rest]);
  return atOnce() ? addSongs([t, ...rest], 'now', { this: true }) : addSongs(t, 'queue');
}

/** From a list of mine: Spotify may have the real one. It plays there, outside the room, and only for me. */
const inSpotifyToo = t => t.sp || unknown(t) || (t.want && t.byPid === S.myPid);
export function songMenu(anchor, t, extra = []) {
  const lists = library().playlists.slice(0, 6), inRoom = !!S.roomCode;
  openMenu(anchor, [
    (!inRoom || (can('play') && !waiting())) && { label: inRoom ? 'Play now' : 'Start a room with this', icon: 'play', run: () => addSongs(t, 'now') },
    inRoom && can('play') && { label: 'Play next', icon: 'next', run: () => addSongs(t, 'next') },
    inRoom && can('add') && { label: 'Add to queue', icon: 'queue', run: () => addSongs(t) },
    '-',
    !ownFile(t) && { label: isLiked(t) ? 'Remove from liked' : 'Save to liked songs', icon: 'heart', run: () => toast(toggleLike(t) ? 'Saved to your liked songs' : 'Removed from liked songs') },
    ...(ownFile(t) ? [] : lists.map(p => ({ label: `Add to ${p.name}`, icon: 'library', run: () => toast(addToPlaylist(p.id, t) ? `Added to ${p.name}` : `Already in ${p.name}`) }))),
    !ownFile(t) && { label: 'Add to a new playlist', icon: 'plus', run: () => emit('playlist:new', t) },
    ...(extra.length ? ['-', ...extra] : []),
    unknown(t) && { label: 'Search for it', icon: 'search', run: () => emit('search:for', `${t.title} ${t.author || ''}`.trim()) },
    inSpotifyToo(t) && { label: 'Open in Spotify', icon: 'link', run: () => inSpotify(songInSpotify(t.want || t)) },
    t.page && { label: 'Open the original', icon: 'link', run: () => window.open(t.page, '_blank', 'noopener') },
  ], { label: `Options for ${t.title}` });
}

/** Does it go on with the phone locked? A small lock says yes; YouTube says what it needs before anybody adds it. A song that's
 *  known only by its name says when there's no match for it. */
export const sign = t => {
  if (unknown(t)) return el('span', `tag match${noMatch(t) ? ' none' : ''}`, noMatch(t) ? 'No match' : '');
  if (!playsLocked(t)) return el('span', 'tag needs-screen', icon('eye'), 'Screen on');
  const lock = el('span', 'tag lock', icon('lock'), el('span', 'sr', 'Plays with the phone locked'));
  lock.title = 'Plays with the phone locked';
  return lock;
};
/** What a song is, for any row: its cover, title, artist, length, and what it needs. `why`: one more line. */
export const songFace = (t, why = '') => [cover(t, { small: true }), el('span', 'what', el('b', null, t.title),
  el('span', 'sub', el('span', null, t.author || (t.live ? 'Live radio' : '')), t.live ? el('span', 'tag live', 'Live') : t.duration ? el('span', 'num time', fmt(t.duration)) : null, sign(t)),
  why ? el('span', 'why', why) : null)];
/** A song from a list somebody brought along: the way out of a wrong match, and to the real one, in Spotify, for themselves alone. */
function listKeys(t, spotify) {
  const keys = el('span', 'keys', btn('word-key', 'Swap', () => emit('swap:open', { song: t }), { aria: `Swap ${t.title} for another song` }));
  if (spotify || t.sp) {
    const a = el('a', 'word-key', 'Open in Spotify');
    Object.assign(a, { href: songInSpotify(t), target: '_blank', rel: 'noopener' });
    a.setAttribute('aria-label', `Open ${t.title} in Spotify`);
    a.addEventListener('click', stepOut);
    keys.append(a);
  }
  return keys;
}
/** One line in a list. Options: rest for "play from here" (songs, or what gives them), extra menu items, note for a line about why it's there, spotify when
 *  the list came from there. */
export function songRow(t, { rest = [], add = true, extra = [], note = '', spotify = false } = {}) {
  const li = el('li', 'song'), brought = listed(t), why = note || (t.plays ? `Plays “${t.plays[0]}”${t.plays[1] ? ` by ${t.plays[1]}` : ''}` : '');
  li.dataset.key = keyOf(t);
  li.append(...songFace(t, why), btn('hit', '', () => tapSong(t, rest), { aria: `${noMatch(t) ? 'Choose something for' : S.roomCode && !can('play') ? 'Add' : 'Play'} ${t.title}${t.author ? ` by ${t.author}` : ''}` }));
  if (brought) { li.classList.add('brought'); li.dataset.listed = brought; li.append(listKeys(t, spotify)); }
  const acts = el('span', 'acts');
  if (add && !brought) {
    const b = btn('icon', '', async () => { if (await addSongs(t)) { b.replaceChildren(icon('check')); b.classList.add('on'); } }, { icon: 'plus', aria: `Add ${t.title} to the queue` });
    b.classList.add('add');
    acts.append(b);
  }
  const more = btn('icon', '', () => songMenu(more, t, extra), { icon: 'dots', aria: `Options for ${t.title}` });
  more.setAttribute('aria-haspopup', 'menu');
  acts.append(more);
  li.append(acts);
  markRow(li);
  return li;
}
export const songRows = rows => el('ul', 'songs', ...rows);
export const songList = (items, opts = {}) => songRows(items.map((t, i) => songRow(t, { ...opts, rest: opts.playAll ? items.slice(i + 1, i + 40) : [] })));
/** A cover in a shelf. */
export function songCard(t) {
  const li = el('li', 'card', cover(t), el('b', null, t.title), el('span', 'by cut', t.author));
  li.dataset.key = keyOf(t);
  const more = btn('icon more', '', () => songMenu(more, t), { icon: 'dots', aria: `Options for ${t.title}` });
  more.setAttribute('aria-haspopup', 'menu');
  li.append(btn('hit', '', () => tapSong(t), { aria: `Play ${t.title}${t.author ? ` by ${t.author}` : ''}` }), more);
  markRow(li);
  return li;
}
export const skeletonRows = (n = 6) => el('ul', 'songs arriving', ...Array.from({ length: n }, () => el('li', 'song', el('span', 'cover skeleton'), el('span', 'what', bar('62%'), bar('38%')))));
const bar = w => { const s = el('span', 'skeleton'); s.style.cssText = `height:13px;width:${w};margin:.2rem 0`; return s; };
export const skeletonCards = (n = 8) => Array.from({ length: n }, () => el('li', 'card', el('span', 'cover skeleton'), bar('80%'), bar('50%')));

// A still dot in the song's colour on the cover of whatever is playing, everywhere it appears. (Only people move to the beat.)
let playingKey = '';
function markRow(li) {
  const on_ = li.dataset.key === playingKey;
  if (li.classList.contains('on') === on_) return;
  li.classList.toggle('on', on_);
  if (on_) li.querySelector('.cover')?.append(el('span', 'on-mark')); else li.querySelector('.on-mark')?.remove();
}
const update = () => {
  const m = nowPlaying(), key = m && !m.hidden ? keyOf(m) : '';
  if (key === playingKey) return; // (rows that are drawn meanwhile look for themselves)
  playingKey = key;
  $('#view').querySelectorAll('[data-key]').forEach(markRow);
};
on('engine:change', update);
on('render', update);
on('view:change', update);
on('room:left', update);

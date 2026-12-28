// Song rows and cards, and what happens when you tap one.
//   Not in a room: starts one with that song. Alone: plays it now.
//   With friends and music on: adds it to the queue, so nobody's song gets cut off.
//   Whoever ends the silence in a room is taken there, to see it light up. Adding with + leaves you where you are.
import { $, btn, confirmDialog, el, icon } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, alone, can, gameRunning, waiting } from '../../core/state.js';
import { go } from '../../core/views.js';
import { ask, reply } from '../../core/socket.js';
import { nameCovers } from '../../core/covers.js';
import { cover } from '../../ui/art.js';
import { openMenu } from '../../ui/menu.js';
import { toast } from '../../ui/toast.js';
import { fmt } from '../../utils/format.js';
import { forServer, keyOf, ownFile, playsLocked } from '../../utils/media.js';
import { isPlaying, nowPlaying } from '../../engine/index.js';
import { isLiked, library, toggleLike, addToPlaylist } from '../library/store.js';
import { songInSpotify } from '../../utils/spotify.js';
import { inSpotify } from './spotify.js';
import { lookUp, setVideosToo, unknown, unsure, whyNot } from './lookup.js';

const short = t => (t.length > 42 ? `${t.slice(0, 40)}…` : t);
export const silent = () => !isPlaying() || !nowPlaying();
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
  const list = Array.isArray(songs) ? songs : [songs];
  if (!list.length) return false;
  if (list.length > 50 || list.some(unsure)) return bringIn(list, mode, exact || list.length === 1);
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
let feed = null; // { songs, code, missing }
/** `exact`: somebody tapped the first one, so no other song may play in its place. */
async function bringIn(list, mode, exact = false) {
  const rest = [...list], first = unknown(list[0]) || list.length === 1 ? list[0] : null, left = [];
  if (first && unknown(first)) toast(`Looking for “${short(first.title)}”…`, { ms: 12000 });
  let track = null, why = '';
  for (let tries = 0; rest.length && !track && tries < (exact ? 1 : 25); tries++) {
    const t = rest.shift(), r = await lookUp(t);
    track = r.track; why ||= r.why;
    if (r.why === 'tube') left.push(t); else if (r.why && r.why !== 'none') break;
  }
  if (!track && left.length) return elsewhere(list, left, mode);
  if (!track) { toast(`“${short(list[0].title)}” ${whyNot[why] || whyNot.none}.`, { ms: 7000 }); return false; }
  const start = async () => {
    const r = await send([track], mode);
    if (!r?.ok && !r?.duplicate) { toast(r?.error || 'Couldn’t add that song.'); return false; }
    if (rest.length) { feed = { songs: rest, code: S.roomCode, missing: 0, left }; toast(`${r.started ? 'Playing' : 'Added'} “${short(r.title || track.title)}”. ${rest.length === 1 ? 'One more follows' : `${rest.length} more follow`}.`); fill(); } else toast(r.started ? `Playing “${short(r.title)}”` : r.ok ? `Added “${short(r.title)}” to the queue` : r.error);
    return true;
  };
  if (S.roomCode) return start();
  emit('room:create', { then: start, song: track });
  return true;
}
/** Nothing of it plays in the background here. Whoever taps a song in a room wants it in the room, so its YouTube video comes first.
 *  Spotify's app is the other way, and says what it is: outside the room, for one person. */
async function elsewhere(list, left, mode) {
  $('#toast').classList.remove('show');
  const one = left.length === 1 || list.length === 1, t = left[0];
  const say = await confirmDialog({
    title: one ? `Play the video of “${short(t.title)}”?` : 'Play the videos of these songs?',
    text: one ? 'It plays here for everyone in the room, while the screen is on. The Spotify app plays the song with the phone locked too, but outside the room, and only you hear it.'
      : 'They play here for everyone in the room, while the screen is on. The Spotify app plays the songs with the phone locked too, but outside the room, and only you hear them.',
    yes: mode === 'now' ? 'Play here for everyone' : 'Add it here for everyone', other: 'Leave for the Spotify app',
  });
  if (say === 'other') return inSpotify(songInSpotify(t)), false;
  if (!say) return false;
  if (!one) { setVideosToo(true); emit('library:change'); return addSongs(list, mode); }
  const { track, why } = await lookUp(t, { video: true });
  if (!track) { toast(`“${short(t.title)}” ${whyNot[why] || whyNot.none}.`, { ms: 7000 }); return false; }
  return addSongs({ ...track, was: undefined }, mode);
}
let filling = false;
async function fill() {
  if (filling) return;
  filling = true;
  try {
    while (feed && feed.code === S.roomCode && feed.songs.length && (S.room?.queue?.length || 0) < AHEAD) {
      const f = feed, t = f.songs[0], { track, why } = await lookUp(t);
      if (feed !== f || f.code !== S.roomCode) break;
      if (!track && !['none', 'off', 'tube'].includes(why)) { toast(`${why === 'later' ? 'YouTube’s free searches are used up for today' : 'No connection'}, so ${f.songs.length === 1 ? 'one song waits' : `${f.songs.length} songs wait`} in your playlist.`, { ms: 7000 }); feed = null; break; }
      f.songs.shift();
      if (!track) { if (why === 'tube') f.left.push(t); else f.missing++; continue; }
      const r = await send([track], 'queue');
      if (!r?.ok && !r?.duplicate) { if (!/up to|full/.test(r?.error || '')) feed = null; else f.songs.unshift(t); break; } // no room in the queue: later
      await new Promise(done => setTimeout(done, 250));
    }
    if (feed && !feed.songs.length && feed.left.length) {
      const { left } = feed;
      toast(`${left.length === 1 ? 'One song' : `${left.length} songs`} of that list ${left.length === 1 ? 'isn’t' : 'aren’t'} on Audius.`, { ms: 9000, action: { label: left.length === 1 ? 'Play its video' : 'Play their videos', run: () => { setVideosToo(true); emit('library:change'); addSongs(left); } } });
      feed = null;
    } else if (feed && !feed.songs.length) { if (feed.missing) toast(feed.missing === 1 ? 'One song of that list couldn’t be found.' : `${feed.missing} songs of that list couldn’t be found.`, { ms: 6000 }); feed = null; }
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
/** A plain tap on a song. `rest` are the songs after it in the same list, queued behind it when it plays now. */
export function tapSong(t, rest = []) {
  if (!S.roomCode) return [t, ...rest].some(unsure) ? addSongs([t, ...rest], 'now', { this: true }) : startRoomWith([t, ...rest]);
  if (waiting()) return addSongs(t, 'queue');
  if (can('play') && !gameRunning() && (alone() || silent())) return addSongs([t, ...rest], 'now', { this: true });
  return addSongs(t, 'queue');
}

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
    (t.sp || unknown(t)) && { label: 'Leave for the Spotify app', icon: 'link', run: () => inSpotify(songInSpotify(t)) },
    t.page && { label: 'Open the original', icon: 'link', run: () => window.open(t.page, '_blank', 'noopener') },
  ], { label: `Options for ${t.title}` });
}

/** Does it go on with the phone locked? A small lock says yes; YouTube needs the screen. Not known yet: nothing. */
const screenOn = t => {
  if (unknown(t)) return null;
  if (!playsLocked(t)) return el('span', 'tag needs-screen', icon('eye'), 'Screen on');
  const lock = el('span', 'tag lock', icon('lock'), el('span', 'sr', 'Plays with the phone locked'));
  lock.title = 'Plays with the phone locked';
  return lock;
};
/** One line in a list. Options: rest for "play from here", extra menu items, note for a line about why it's there. */
export function songRow(t, { rest = [], add = true, extra = [], number = null, note = '' } = {}) {
  const li = el('li', 'song');
  li.dataset.key = keyOf(t);
  const sub = el('span', 'sub', el('span', null, t.author || (t.live ? 'Live radio' : '')), t.live ? el('span', 'tag live', 'Live') : t.duration ? el('span', 'num time', fmt(t.duration)) : null, screenOn(t));
  li.append(cover(t, { small: true }), el('span', 'what', el('b', null, t.title), sub, note ? el('span', 'why', note) : null),
    btn('hit', '', () => tapSong(t, rest), { aria: `${S.roomCode && !can('play') ? 'Add' : 'Play'} ${t.title}${t.author ? ` by ${t.author}` : ''}` }));
  const acts = el('span', 'acts');
  if (add) {
    const b = btn('icon', '', async () => { if (await addSongs(t)) { b.replaceChildren(icon('check')); b.classList.add('on'); } }, { icon: 'plus', aria: `Add ${t.title} to the queue` });
    b.classList.add('add');
    acts.append(b);
  }
  const more = btn('icon', '', () => songMenu(more, t, extra), { icon: 'dots', aria: `Options for ${t.title}` });
  more.setAttribute('aria-haspopup', 'menu');
  acts.append(more);
  li.append(acts);
  if (number != null) li.dataset.n = number;
  return li;
}
export const songList = (items, opts = {}) => { const ul = el('ul', 'songs', ...items.map((t, i) => songRow(t, { ...opts, rest: opts.playAll ? items.slice(i + 1, i + (items.some(unknown) ? 500 : 40)) : [] }))); mark(ul); return ul; };
/** A cover in a shelf. */
export function songCard(t) {
  const li = el('li', 'card', cover(t), el('b', null, t.title), el('span', 'by cut', t.author));
  li.dataset.key = keyOf(t);
  const more = btn('icon more', '', () => songMenu(more, t), { icon: 'dots', aria: `Options for ${t.title}` });
  more.setAttribute('aria-haspopup', 'menu');
  li.append(btn('hit', '', () => tapSong(t), { aria: `Play ${t.title}${t.author ? ` by ${t.author}` : ''}` }), more);
  return li;
}
export const skeletonRows = (n = 6) => el('ul', 'songs arriving', ...Array.from({ length: n }, () => el('li', 'song', el('span', 'cover skeleton'), el('span', 'what', bar('62%'), bar('38%')))));
const bar = w => { const s = el('span', 'skeleton'); s.style.cssText = `height:13px;width:${w};margin:.2rem 0`; return s; };
export const skeletonCards = (n = 8) => Array.from({ length: n }, () => el('li', 'card', el('span', 'cover skeleton'), bar('80%'), bar('50%')));

// Little moving bars on the cover of whatever is playing, everywhere it appears.
let playingKey = '';
function mark(root = document) {
  root.querySelectorAll('[data-key]').forEach(li => {
    const on_ = li.dataset.key === playingKey, c = li.querySelector('.cover');
    li.classList.toggle('on', on_);
    const had = c?.querySelector('.bars');
    if (on_ && c && !had) c.append(el('span', `bars${isPlaying() ? ' go' : ''}`, el('i'), el('i'), el('i')));
    else if (!on_) had?.remove(); else had.classList.toggle('go', isPlaying());
  });
}
const update = () => { const m = nowPlaying(); playingKey = m && !m.hidden ? keyOf(m) : ''; mark($('#view')); };
on('engine:change', update);
on('render', update);
on('view:change', update);
on('room:left', update);

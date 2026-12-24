// Song rows and cards, and what happens when you tap one.
//   Not in a room: starts one with that song. Alone: plays it now.
//   With friends and music on: adds it to the queue, so nobody's song gets cut off.
import { $, btn, el, icon } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, alone, can, gameRunning, waiting } from '../../core/state.js';
import { ask, reply } from '../../core/socket.js';
import { nameCovers } from '../../core/covers.js';
import { cover } from '../../ui/art.js';
import { openMenu } from '../../ui/menu.js';
import { toast } from '../../ui/toast.js';
import { fmt } from '../../utils/format.js';
import { forServer, keyOf, ownFile, playsLocked } from '../../utils/media.js';
import { isPlaying, nowPlaying } from '../../engine/index.js';
import { isLiked, library, toggleLike, addToPlaylist } from '../library/store.js';

const short = t => (t.length > 42 ? `${t.slice(0, 40)}…` : t);
/** Sends up to 50 songs to the room. Covers of songs from this phone follow by themselves: all in one message would be too much. */
async function send(list, mode) {
  const { tracks, follow } = await nameCovers(list.slice(0, 50).map(forServer));
  const r = await ask('song:add', { ...(tracks.length === 1 ? { track: tracks[0] } : { tracks }), mode });
  if (r?.ok) follow();
  return r;
}
/** Adds songs. mode: 'now', 'next' or 'queue'. Resolves true when it worked. */
export async function addSongs(songs, mode = 'queue') {
  const list = Array.isArray(songs) ? songs : [songs];
  if (!list.length) return false;
  if (!S.roomCode) { startRoomWith(list); return true; }
  const r = await send(list, mode);
  if (!r?.ok) { toast(r?.error || 'Couldn’t add that song.'); return false; }
  const what = r.added > 1 ? `${r.added} songs` : `“${short(r.title)}”`;
  if (r.waiting && !r.pending) toast(`Added ${what} for the party`);
  else if (r.pending) toast(`Sent ${what} to the host to approve`);
  else if (r.started) { if (r.added > 1) toast(`Playing ${what}`); } else if (mode === 'next') toast(`${what} plays next`);
  else {
    const undo = list.length === 1 && S.isCtl && !gameRunning();
    toast(`Added ${what} to the queue`, undo ? { action: { label: 'Play now', run: () => { const q = S.room?.queue.find(x => keyOf(x) === keyOf(list[0])); if (q) ask('queue:play', { id: q.id }).then(reply); } } } : {});
  }
  return true;
}
function startRoomWith(list) {
  emit('room:create', { then: () => send(list, 'now').then(reply) });
}
/** A plain tap on a song. `rest` are the songs after it in the same list, queued behind it when it plays now. */
export function tapSong(t, rest = []) {
  if (!S.roomCode) return startRoomWith([t, ...rest]);
  if (waiting()) return addSongs(t, 'queue');
  const quiet = !isPlaying() || !nowPlaying();
  if (S.isCtl && !gameRunning() && (alone() || quiet)) return addSongs([t, ...rest], 'now');
  return addSongs(t, 'queue');
}

export function songMenu(anchor, t, extra = []) {
  const lists = library().playlists.slice(0, 6), inRoom = !!S.roomCode;
  openMenu(anchor, [
    (!inRoom || (S.isCtl && !waiting())) && { label: inRoom ? 'Play now' : 'Start a room with this', icon: 'play', run: () => addSongs(t, 'now') },
    inRoom && S.isCtl && { label: 'Play next', icon: 'next', run: () => addSongs(t, 'next') },
    inRoom && can('add') && { label: 'Add to queue', icon: 'queue', run: () => addSongs(t) },
    '-',
    !ownFile(t) && { label: isLiked(t) ? 'Remove from liked' : 'Save to liked songs', icon: 'heart', run: () => toast(toggleLike(t) ? 'Saved to your liked songs' : 'Removed from liked songs') },
    ...(ownFile(t) ? [] : lists.map(p => ({ label: `Add to ${p.name}`, icon: 'library', run: () => toast(addToPlaylist(p.id, t) ? `Added to ${p.name}` : `Already in ${p.name}`) }))),
    !ownFile(t) && { label: 'Add to a new playlist', icon: 'plus', run: () => emit('playlist:new', t) },
    ...(extra.length ? ['-', ...extra] : []),
    t.page && { label: 'Open the original', icon: 'link', run: () => window.open(t.page, '_blank', 'noopener') },
  ], { label: `Options for ${t.title}` });
}

const screenOn = t => (playsLocked(t) ? null : el('span', 'tag', icon('eye'), 'Screen on'));
/** One line in a list. Options: rest for "play from here", extra menu items, note for a line about why it's there. */
export function songRow(t, { rest = [], add = true, extra = [], number = null, note = '' } = {}) {
  const li = el('li', 'song');
  li.dataset.key = keyOf(t);
  const sub = el('span', 'sub', el('span', null, t.author || (t.live ? 'Live radio' : '')), t.live ? el('span', 'tag live', 'Live') : t.duration ? el('span', 'num', fmt(t.duration)) : null, screenOn(t));
  li.append(cover(t, { small: true }), el('span', 'what', el('b', null, t.title), sub, note ? el('span', 'why', note) : null),
    btn('hit', '', () => tapSong(t, rest), { aria: `${S.roomCode && !S.isCtl ? 'Add' : 'Play'} ${t.title}${t.author ? ` by ${t.author}` : ''}` }));
  const acts = el('span', 'acts');
  if (add) {
    const b = btn('icon', '', async () => { if (await addSongs(t)) { b.replaceChildren(icon('check')); b.classList.add('on'); } }, { icon: 'plus', aria: `Add ${t.title} to the queue` });
    acts.append(b);
  }
  const more = btn('icon', '', () => songMenu(more, t, extra), { icon: 'dots', aria: `Options for ${t.title}` });
  more.setAttribute('aria-haspopup', 'menu');
  acts.append(more);
  li.append(acts);
  if (number != null) li.dataset.n = number;
  return li;
}
export const songList = (items, opts = {}) => { const ul = el('ul', 'songs', ...items.map((t, i) => songRow(t, { ...opts, rest: opts.playAll ? items.slice(i + 1, i + 40) : [] }))); mark(ul); return ul; };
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

// Library: liked songs, playlists, songs from this device, and what you've listened to. Each opens as a page of its own, so the
// phone's back button leads from a list to the library, and from there to where you came from.
// Listens: view:change, view:back, library:change ({ found }), library:show (a playlist's id), playlist:new (song), engine:change,
//          files:pick, files:add. Sends: bring:open, history:open, me:open
import './library.css';
import { $, btn, confirmDialog, dialogSetup, el, icon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, can } from '../../core/state.js';
import { accountsOn, signedIn } from '../../core/account.js';
import { currentView, go, pageOf } from '../../core/views.js';
import { cover } from '../../ui/art.js';
import { openMenu } from '../../ui/menu.js';
import { toast } from '../../ui/toast.js';
import { listed, unknown } from '../../utils/media.js';
import { nowPlaying } from '../../engine/index.js';
import { stepOut } from '../songs/spotify.js';
import { listInSpotify } from '../../utils/spotify.js';
import { adoptFile, getFile, readFile } from '../../engine/files.js';
import { addSongs, atOnce, songRow, songRows } from '../songs/index.js';
import { saveSong, savedSongs, removeSong } from './files-db.js';
import { addHistory, clearHistory, createPlaylist, deletePlaylist, library, movePlaylistSong, noMatch, playlist, removeFromPlaylist, renamePlaylist, toggleLike } from './store.js';
import { unwatch, watch } from './matching.js';

const OWN = { liked: 'Liked songs', files: 'From this device', history: 'Listened lately' };
let open = null; // null (the library itself), one of OWN, or a playlist's id
let mine = [];   // songs saved from this device
let above = 0;   // how far down the library was when a list was opened
const page = pageOf('library'), body = $('#libBody');
const count = n => (n === 1 ? '1 song' : `${n.toLocaleString()} songs`);
const shuffled = a => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const songsIn = id => (id === 'files' ? mine.map(({ blob, ...t }) => t) : OWN[id] ? library()[id] : playlist(id)?.items || []);
const empty = (title, text) => el('div', 'empty', el('b', null, title), el('p', null, text));

// ---------- the library itself ----------
/** A playlist's picture: its first four covers, or its name. */
function quad(p) {
  const arts = [...new Map(p.items.filter(t => t.art).map(t => [t.art, t])).values()].slice(0, 4);
  return arts.length === 4 ? el('span', 'cover quad', ...arts.map(t => cover(t, { small: true }))) : cover(arts[0] || { title: p.name, author: p.name }, { small: true });
}
function row(pic, name, line, run, more) {
  const li = el('li', null, pic, el('span', 'grow', el('b', 'cut', name), line ? el('span', 'line cut', line) : null), btn('hit', '', run, { aria: name }));
  if (more) { const b = btn('icon', '', () => openMenu(b, more, { label: `Options for ${name}` }), { icon: 'dots', aria: `Options for ${name}` }); b.setAttribute('aria-haspopup', 'menu'); li.append(b); }
  return li;
}
const listRow = p => row(quad(p), p.name, `${count(p.items.length)}${p.from === 'Spotify' ? ', from Spotify' : ''}`, () => show(p.id), [
  { label: 'Rename', icon: 'edit', run: () => ask_(p) },
  { label: 'Delete playlist', icon: 'trash', danger: true, run: async () => { if (await confirmDialog({ title: `Delete “${p.name}”?`, text: 'The songs stay in OneMeet; only the playlist goes.', yes: 'Delete playlist', danger: true })) deletePlaylist(p.id); } },
]);
function drawLibrary() {
  const lib = library();
  body.replaceChildren(
    el('ul', 'rows',
      row(icon('heart'), OWN.liked, lib.liked.length ? count(lib.liked.length) : 'Tap the heart while a song plays', () => show('liked')),
      row(icon('file'), OWN.files, mine.length ? count(mine.length) : 'Your own files, for you and your friends', () => show('files')),
      signedIn() ? row(icon('room'), 'Your rooms', 'Chats and songs from the last year', () => emit('history:open')) : '',
      row(icon('clock'), OWN.history, lib.history.length ? count(lib.history.length) : 'Nothing yet', () => show('history'))),
    el('section', null, el('h2', null, 'Playlists'), el('ul', 'rows',
      row(icon('drop'), 'Bring your playlists', 'From Spotify, or any list of songs', () => emit('bring:open')),
      ...lib.playlists.map(listRow),
      row(icon('plus'), 'New playlist', '', () => ask_()))),
    signedIn() || (S.session && S.config.sync) ? el('p', 'muted', 'Kept in your account, on every device you sign in on.')
      : el('p', 'muted', 'Your library is kept on this device. ', accountsOn() || S.config.sync ? btn('link', 'Sign in to have it everywhere', () => emit('me:open')) : ''));
}

// ---------- one list ----------
function playKeys(id, ...more) {
  const wait = S.roomCode && !can('play'), play = how => () => addSongs(how(songsIn(id)), wait ? 'queue' : 'now');
  return el('div', 'lib-acts', btn('btn primary', wait ? 'Add all to queue' : 'Play', play(a => a), { icon: wait ? 'plus' : 'play' }), btn('btn', 'Shuffle', play(shuffled), { icon: 'shuffle' }), ...more);
}
const fromSpotify = p => !!p && (p.from === 'Spotify' || !!p.sp || p.items.some(t => t.sp));
/** The whole list in Spotify's own app, for whoever brought it. */
function wayOut(p) {
  const a = el('a', 'word-key', 'Open in Spotify');
  Object.assign(a, { href: listInSpotify(p), target: '_blank', rel: 'noopener' });
  a.addEventListener('click', () => { stepOut(); if (!p.sp) toast(`Open “${p.name}” there.`); });
  return a;
}
let trouble = '';
/** How many songs, where they're from, and how many of them don't play. */
function say() {
  const p = playlist(open), list = songsIn(open), line = $('#libSay'), names = list.some(listed), none = list.filter(noMatch).length;
  if (!line) return;
  line.replaceChildren(...[
    `${count(list.length)}${fromSpotify(p) ? ', from Spotify: the names, the artists and the order. The music comes from Audius.' : names ? '. The music for the names on this list comes from Audius.' : ''}`,
    none ? ` ${none === 1 ? 'One song has' : `${none.toLocaleString()} songs have`} no match so far.` : '',
    trouble ? ` ${trouble === 'offline' ? 'There’s no internet connection right now' : 'Some couldn’t be looked up just now'}. ` : '',
    trouble ? btn('link', 'Try again', () => { trouble = ''; say(); look(); }) : '',
  ].filter(Boolean));
}
/** Songs known by name that come into view are looked up. */
function look() {
  const list = songsIn(open);
  watch([...body.querySelectorAll('.song')].map((li, i) => [li, list[i]]).filter(([li, t]) => t && unknown(t) && !noMatch(t) && li.dataset.listed), page, why => { trouble = why; say(); });
}
function songLine(t, i) {
  const id = open, p = playlist(id), n = songsIn(id).length, brought = !!listed(t);
  const unlike = () => { toggleLike(t); toast('Removed from liked songs', { action: { label: 'Undo', run: () => toggleLike(t) } }); };
  const li = songRow(t, { rest: () => songsIn(id).slice(i + 1, i + 500), spotify: fromSpotify(p), extra: p ? [
    i > 0 && { label: 'Move up', icon: 'up', run: () => movePlaylistSong(p.id, i, i - 1) },
    i < n - 1 && { label: 'Move down', icon: 'down', run: () => movePlaylistSong(p.id, i, i + 1) },
    { label: 'Remove from playlist', icon: 'trash', danger: true, run: () => removeFromPlaylist(p.id, t) },
  ] : [] });
  const acts = li.querySelector('.acts');
  if (id === 'liked' && !brought) acts.prepend(btn('icon on', '', unlike, { icon: 'heart', aria: `Remove ${t.title} from liked songs` }));
  if (id === 'files') acts.append(btn('icon', '', async () => { await removeSong(t.ref); await loadMine(); }, { icon: 'trash', aria: `Remove ${t.title} from this device’s list` }));
  return li;
}
function drawList() {
  const p = playlist(open), list = songsIn(open);
  const nothing = open === 'files' ? empty('No songs added yet', 'MP3, M4A, OGG, WAV and FLAC files work.')
    : empty('Nothing here yet', p ? 'Use the three dots on any song to add it to this playlist.' : open === 'liked' ? 'Tap the heart while a song plays to keep it here.' : 'Songs you hear show up here.');
  const pick = open === 'files' && btn(list.length ? 'btn' : 'btn primary', 'Add songs from this device', () => $('#filePicker').click(), { icon: 'plus' });
  const line = el('p', 'muted', open === 'files' ? 'They stay on this device. In a private room, friends’ phones get them straight from yours while you’re in the room. Only share music you have the right to share.' : '');
  if (open !== 'files') { line.id = 'libSay'; line.setAttribute('role', 'status'); }
  body.replaceChildren(...[
    (list.length || pick) && el('div', 'lib-top', list.length ? playKeys(open, pick || '', fromSpotify(p) ? wayOut(p) : '') : el('div', 'lib-acts', pick), line),
    list.length ? songRows(list.map(songLine)) : nothing,
    open === 'history' && list.length ? el('div', 'lib-acts', btn('btn quiet small', 'Clear this list', clearHistory)) : null,
  ].filter(Boolean));
  say();
  look();
}
function draw() {
  if (currentView() !== 'library') return;
  if (open && !OWN[open] && !playlist(open)) open = null;
  setText($('#libTitle'), !open ? 'Library' : OWN[open] || playlist(open).name);
  $('#libBack').setAttribute('aria-label', open ? 'Back to library' : 'Back');
  unwatch();
  if (open) drawList(); else drawLibrary();
}
/** Some of the names were looked up: only their rows are drawn anew, so nothing jumps under anybody's finger. */
function renew(found) {
  const list = songsIn(open);
  [...body.querySelectorAll('.song')].forEach((li, i) => {
    if (!found.has(li.dataset.listed) || !list[i]) return;
    const at = [...li.querySelectorAll('button, a')].indexOf(document.activeElement), now = songLine(list[i], i);
    li.replaceWith(now);
    if (at >= 0) now.querySelectorAll('button, a')[at]?.focus({ preventScroll: true });
  });
  say();
}

// ---------- from one to the other ----------
function turnTo(id, { top = 0 } = {}) { open = id; trouble = ''; draw(); page.scrollTop = top; }
function show(id) {
  if (!open) above = page.scrollTop;
  history.pushState({ view: 'library', list: id, deep: true }, '');
  turnTo(id);
  $('#libTitle').focus({ preventScroll: true });
}
on('library:show', id => { go('library'); show(id); });
on('view:change', v => {
  if (v !== 'library') return unwatch();
  const id = history.state?.list || null;
  if (id === open && body.childElementCount) draw(); else turnTo(id);
});
on('view:back', s => { if (currentView() === 'library' && (s.list || null) !== open) turnTo(s.list || null, { top: s.list ? 0 : above }); });

// ---------- naming a playlist ----------
const dialog = dialogSetup($('#playlistDialog'));
let editing = null, adding = null;
function ask_(p = null, song = null) {
  editing = p; adding = song;
  $('#playlistDialogTitle').textContent = p ? 'Rename playlist' : 'New playlist';
  $('#playlistSave').textContent = p ? 'Save name' : 'Create playlist';
  $('#playlistName').value = p?.name || '';
  dialog.showModal();
  $('#playlistName').select();
}
$('#playlistForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('#playlistName').value.trim();
  if (!name) return;
  dialog.close();
  if (editing) return renamePlaylist(editing.id, name);
  const p = createPlaylist(name, adding ? [adding] : []);
  toast(adding ? `Added to ${p.name}` : `Created ${p.name}`);
  if (!adding && currentView() === 'library') show(p.id);
});
on('playlist:new', song => ask_(null, song));

// ---------- songs from this device ----------
async function loadMine() {
  mine = await savedSongs();
  for (const s of mine) if (!getFile(s.ref)) adoptFile(s.ref, s.blob);
  if (!open || open === 'files') draw();
}
on('files:pick', () => $('#filePicker').click());
$('#filePicker').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; addFiles(files); });
on('files:add', files => addFiles(files));
async function addFiles(files) {
  const picked = files.slice(0, 30);
  if (!picked.length) return;
  toast(picked.length === 1 ? 'Reading your song…' : `Reading ${picked.length} songs…`, { ms: 20000 });
  const good = [];
  let problem = '';
  for (const f of picked) {
    try { const song = await readFile(f); good.push(song); await saveSong(song, getFile(song.ref).blob).catch(() => { problem = 'This browser is out of space, so some songs won’t be here next time.'; }); } catch (err) { problem = err.message; }
  }
  await loadMine();
  if (!good.length) return toast(problem || 'Couldn’t read those files.', { ms: 6000 });
  if (S.offline && S.roomCode) return addSongs(good); // without internet these are the only songs there are
  const what = good.length === 1 ? `“${good[0].title}”` : `${good.length} songs`;
  const now = !S.roomCode || atOnce();
  toast(problem || `Added ${what}`, { action: { label: !S.roomCode ? 'Play' : now ? 'Play in the room' : 'Add to the queue', run: () => addSongs(good, now ? 'now' : 'queue') } });
}
on('app:ready', () => setTimeout(loadMine, 1200));

let heard = null;
const hear = () => { const m = nowPlaying(); if (m && m.id !== heard && !m.hidden) { heard = m.id; addHistory(m); } };
on('engine:change', hear);
on('render', hear);
on('library:change', ({ found } = {}) => { if (found && open && currentView() === 'library') renew(found); else draw(); });
on('account:change', draw);
on('room:entered', draw);
on('room:left', draw);

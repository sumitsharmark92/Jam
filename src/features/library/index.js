// Library: liked songs, playlists, songs from this device, and what you've listened to.
// Listens: view:change, library:change, playlist:new (song), engine:change, files:pick, files:add
import './library.css';
import { $, btn, confirmDialog, dialogSetup, el, icon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, can } from '../../core/state.js';
import { accountsOn, signedIn } from '../../core/account.js';
import { currentView } from '../../core/views.js';
import { cover } from '../../ui/art.js';
import { openMenu } from '../../ui/menu.js';
import { toast } from '../../ui/toast.js';
import { nowPlaying } from '../../engine/index.js';
import { setVideosToo, unknown, videosToo } from '../songs/lookup.js';
import { inSpotify } from '../songs/spotify.js';
import { listInSpotify } from '../../utils/spotify.js';
import { adoptFile, getFile, readFile } from '../../engine/files.js';
import { addSongs, songList } from '../songs/index.js';
import { saveSong, savedSongs, removeSong } from './files-db.js';
import { addHistory, clearHistory, createPlaylist, deletePlaylist, library, movePlaylistSong, playlist, removeFromPlaylist, renamePlaylist, toggleLike } from './store.js';

let open = null; // null (the list), 'liked', 'history', 'files' or a playlist id
let mine = [];   // songs saved from this device
const count = n => (n === 1 ? '1 song' : `${n} songs`);
const shuffled = a => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

/** A playlist's picture: its first four covers, or its name. */
function quad(p) {
  const arts = [...new Map(p.items.filter(t => t.art).map(t => [t.art, t])).values()].slice(0, 4);
  return arts.length === 4 ? el('span', 'cover quad', ...arts.map(t => cover(t, { small: true }))) : cover(arts[0] || { title: p.name, author: p.name });
}
function item({ name, line, pic, badge, run, more }) {
  const li = el('li', 'lib-item', badge ? el('span', `badge${badge === 'heart' ? ' liked' : ''}`, icon(badge)) : pic, el('span', 'grow', el('b', 'cut', name), el('span', 'cut', line)), btn('hit', '', run, { aria: `Open ${name}` }));
  if (more) { const b = btn('icon', '', () => openMenu(b, more), { icon: 'dots', aria: `Options for ${name}` }); li.append(b); }
  return li;
}
function playButtons(list) {
  if (!list.length) return null;
  const inRoom = S.roomCode && !can('play');
  return el('div', 'lib-acts', btn('btn primary', inRoom ? 'Add all to queue' : 'Play', () => addSongs(list, inRoom ? 'queue' : 'now'), { icon: inRoom ? 'plus' : 'play' }), btn('btn', 'Shuffle', () => addSongs(shuffled(list), inRoom ? 'queue' : 'now'), { icon: 'shuffle' }));
}
/** A playlist from Spotify: together with friends first, from what plays in the background here. Spotify's own app is the way out of the room, for yourself. */
function spotifyButtons(p) {
  const together = playButtons(p.items);
  if (!together) return null;
  setText(together.firstChild.lastChild, S.roomCode && !can('play') ? 'Add all to queue' : 'Play together here');
  const box = el('input'); box.type = 'checkbox'; box.id = 'listVideos'; box.checked = videosToo();
  box.addEventListener('change', () => setVideosToo(box.checked));
  return el('div', 'from-spotify',
    together,
    el('p', 'muted', 'Everyone in the room hears these. OneMeet looks for each song on Audius, where music goes on in the background.'),
    el('label', 'switch', el('b', null, 'Use YouTube for missing songs'), el('small', null, 'Plays the video. It stops when you leave OneMeet or lock the phone.'), box),
    btn('btn', 'Leave for the Spotify app', () => { inSpotify(listInSpotify(p)); if (!p.sp) toast(`Open “${p.name}” there. Connect Spotify again under “Bring your playlists”, and this button goes straight to it.`, { ms: 9000 }); }, { icon: 'link' }),
    el('p', 'muted', 'It plays the real songs, also with the phone locked, but outside the room. Only you hear them.'));
}
const empty = (title, text) => el('div', 'empty', el('b', null, title), el('p', null, text));

function draw() {
  if (currentView() !== 'library') return;
  const lib = library(), body = $('#libBody'), p = open && playlist(open);
  if (open && !p && !['liked', 'history', 'files'].includes(open)) open = null;
  $('#libBack').hidden = !open;
  setText($('#libTitle'), !open ? 'Library' : p ? p.name : { liked: 'Liked songs', history: 'Listened lately', files: 'From this device' }[open]);
  if (!open) {
    const own = [
      item({ name: 'Liked songs', line: lib.liked.length ? count(lib.liked.length) : 'Tap the heart on any song', badge: 'heart', run: () => show('liked') }),
      item({ name: 'From this device', line: mine.length ? count(mine.length) : 'Play your own files with friends', badge: 'file', run: () => show('files') }),
      ...(signedIn() ? [item({ name: 'Your rooms', line: 'Chats and songs from the last year', badge: 'room', run: () => emit('history:open') })] : []),
      item({ name: 'Listened lately', line: lib.history.length ? count(lib.history.length) : 'Nothing yet', badge: 'clock', run: () => show('history') }),
    ], bring = el('div', 'bring-card', el('span', 'badge', icon('drop')), el('span', 'grow', el('b', null, 'Bring your playlists'), el('span', 'muted', 'From Spotify, just as they are, or from any list of songs')), btn('hit', '', () => emit('bring:open'), { aria: 'Bring your playlists' }));
    body.replaceChildren(
      el('ul', 'lib-list three', ...own),
      el('section', null, el('h2', null, 'Playlists'), bring, lib.playlists.length ? el('ul', 'lib-list', ...lib.playlists.map(x => item({
        name: x.name, line: `${count(x.items.length)}${x.from === 'Spotify' ? ', from Spotify' : ''}`, pic: quad(x), run: () => show(x.id),
        more: [{ label: 'Rename', icon: 'edit', run: () => ask_(x) }, { label: 'Delete playlist', icon: 'trash', danger: true, run: async () => { if (await confirmDialog({ title: `Delete “${x.name}”?`, text: 'The songs stay in OneMeet; only the playlist goes.', yes: 'Delete playlist', danger: true })) deletePlaylist(x.id); } }],
      }))) : null),
      el('div', 'lib-acts', btn('btn', 'New playlist', () => ask_(), { icon: 'plus' })),
      signedIn() || (S.session && S.config.sync) ? el('p', 'muted', 'Kept in your account, on every device you sign in on.')
        : el('p', 'muted', 'Your library is kept on this device. ', accountsOn() || S.config.sync ? btn('link', 'Sign in to have it everywhere', () => emit('me:open')) : null));
    return;
  }
  if (open === 'files') {
    const list = mine.map(({ blob, ...t }) => t);
    body.replaceChildren(
      el('p', 'muted', 'Songs you add here stay on this device. In a private room, friends’ phones get them straight from yours while you’re in the room. Only share music you have the right to share.'),
      el('div', 'lib-acts', btn(`btn${list.length ? '' : ' primary'}`, 'Add songs from this device', () => $('#filePicker').click(), { icon: 'plus' }), ...(list.length ? [...playButtons(list).children] : [])),
      list.length ? songList(list, { playAll: true, extra: [] }) : empty('No songs added yet', 'MP3, M4A, OGG, WAV and FLAC files work.'));
    // Files get their own "remove" in the row menu.
    body.querySelectorAll('.song').forEach((li, i) => li.querySelector('.acts').append(btn('icon', '', async () => { await removeSong(list[i].ref); await loadMine(); }, { icon: 'trash', aria: `Remove ${list[i].title} from this device’s list` })));
    return;
  }
  const list = p ? p.items : lib[open], byName = p ? list.filter(unknown).length : 0, spotify = p && (p.from === 'Spotify' || list.some(t => t.sp));
  body.replaceChildren(...[spotify ? spotifyButtons(p) : playButtons(list), byName && !spotify ? el('p', 'muted', `${byName === list.length ? 'These songs are' : `${count(byName)} of these ${byName === 1 ? 'is' : 'are'}`} known by name only. OneMeet finds each one on Audius when it’s about to play.`) : null, list.length ? songList(list, { playAll: true }) : empty('Nothing here yet', p ? 'Use the three dots on any song to add it to this playlist.' : open === 'liked' ? 'Tap the heart on a song to keep it here.' : 'Songs you hear show up here.'),
    open === 'history' && list.length ? btn('btn quiet small', 'Clear this list', clearHistory) : null].filter(Boolean));
  if (p) body.querySelectorAll('.song').forEach((li, i) => {
    const b = btn('icon', '', () => openMenu(b, [
      i > 0 && { label: 'Move up', icon: 'up', run: () => movePlaylistSong(p.id, i, i - 1) },
      i < list.length - 1 && { label: 'Move down', icon: 'down', run: () => movePlaylistSong(p.id, i, i + 1) },
      { label: 'Remove from playlist', icon: 'trash', danger: true, run: () => removeFromPlaylist(p.id, list[i]) },
    ]), { icon: 'grip', aria: `Move or remove ${list[i].title}` });
    li.querySelector('.acts').append(b);
  });
  if (open === 'liked') body.querySelectorAll('.song').forEach((li, i) => li.querySelector('.acts').prepend(btn('icon on', '', () => { const t = list[i]; toggleLike(t); toast('Removed from liked songs', { action: { label: 'Undo', run: () => toggleLike(t) } }); }, { icon: 'heart', aria: `Remove ${list[i].title} from liked songs` })));
}
function show(id) { open = id; draw(); $('#view').scrollTop = 0; $('#libTitle').tabIndex = -1; $('#libTitle').focus({ preventScroll: true }); }
$('#libBack').onclick = () => show(null);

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
  if (editing) renamePlaylist(editing.id, name);
  else { const p = createPlaylist(name, adding ? [adding] : []); toast(adding ? `Added to ${p.name}` : `Created ${p.name}`); if (!adding && currentView() === 'library') open = p.id; }
  dialog.close();
  draw();
});
on('playlist:new', song => ask_(null, song));

// ---------- songs from this device ----------
async function loadMine() {
  mine = await savedSongs();
  for (const s of mine) if (!getFile(s.ref)) adoptFile(s.ref, s.blob);
  draw();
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
  toast(problem || `Added ${what}`, S.roomCode ? { action: { label: 'Play in the room', run: () => addSongs(good) } } : { action: { label: 'Play', run: () => addSongs(good, 'now') } });
}
on('app:ready', () => setTimeout(loadMine, 1200));

let heard = null;
on('engine:change', () => { const m = nowPlaying(); if (m && m.id !== heard && !m.hidden) { heard = m.id; addHistory(m); } });
on('render', () => { const m = nowPlaying(); if (m && m.id !== heard && !m.hidden) { heard = m.id; addHistory(m); } });
on('view:change', v => { if (v === 'library') draw(); });
on('library:change', draw);
on('account:change', draw);
on('room:entered', draw);
on('room:left', draw);

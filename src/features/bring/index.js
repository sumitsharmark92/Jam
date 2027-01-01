// Bring your playlists: Spotify's own "Download your data" file, lists from other apps, or plain text. Choose a file, paste,
// or drop anything on the window. They're kept just as they were, and each song is found when it's about to play.
// Listens: bring:open ({ note }). Sends: search:for, files:add, library:show
import './bring.css';
import { $, dialogSetup, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, can } from '../../core/state.js';
import { go } from '../../core/views.js';
import { toast } from '../../ui/toast.js';
import { looksLikeLink } from '../../utils/links.js';
import { bringPlaylists } from '../library/store.js';
import { addSongs } from '../songs/index.js';
import { holdsLists, readList, readText, toFind } from './read.js';
import { readSpotify, returned, spotifyLink } from './spotify.js';
import { unzip } from './zip.js';
import { configReady } from '../../core/config.js';

const dialog = dialogSetup($('#bringDialog'));
const count = n => (n === 1 ? '1 song' : `${n.toLocaleString()} songs`), lists_ = n => (n === 1 ? 'playlist' : 'playlists');
let found = [], from = '';

function open({ note = '' } = {}) {
  found = [];
  $('#bringStart').hidden = false; $('#bringFound').hidden = true;
  say(note);
  setText($('#bringTitle'), 'Bring your playlists');
  $('#bringHow').open = !!note;
  if (!dialog.open) dialog.showModal();
}
const say = text => { $('#bringNote').hidden = !text; setText($('#bringNote'), text); };
on('bring:open', o => open(o));
/** Why a link isn't enough, and what is. */
const LINK_NOTE = 'Spotify doesn’t let other apps read a playlist from its link. Its own file has everything, and you can get it for free:';
export const spotifyList = url => /^\s*https?:\/\/(open\.)?spotify\.(com|link)\/(?:[\w-]+\/)?(playlist|album|artist|collection|user)\b/i.test(url);
export const explainSpotify = () => open({ note: LINK_NOTE });

// ---------- reading ----------
const audio = f => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i.test(f.name);
async function take(files) {
  const songs = files.filter(audio), rest = files.filter(f => !audio(f));
  if (songs.length) emit('files:add', songs);
  if (!rest.length) return;
  const lists = [];
  let spotify = false, problem = '';
  for (const f of rest.slice(0, 20)) {
    try {
      const parts = /\.zip$/i.test(f.name) || f.type.includes('zip') ? await unzip(f, holdsLists) : f.size > 60 * 1024 * 1024 ? [] : [{ name: f.name, text: await f.text() }];
      for (const p of parts) { const l = readList(p.text, p.name); if (l.length && holdsLists(p.name)) spotify = true; lists.push(...l); }
    } catch (e) { problem = e.message; }
  }
  if (!lists.length) { open({ note: problem || 'There’s no playlist in that file. Spotify’s come in a zip file, or in files whose names start with Playlist.' }); return; }
  show(lists, spotify ? 'Spotify' : 'file');
}
function show(lists, where) {
  from = where;
  found = lists.map(l => ({ ...l, on: true }));
  if (!dialog.open) dialog.showModal();
  say('');
  $('#bringStart').hidden = true; $('#bringFound').hidden = false;
  setText($('#bringTitle'), from === 'Spotify' ? 'Your Spotify playlists' : 'Your playlists');
  $('#bringLists').replaceChildren(...found.map(l => {
    const box = el('input'), names = l.songs.slice(0, 3).map(s => s.title).join(', ');
    box.type = 'checkbox'; box.checked = true;
    box.addEventListener('change', () => { l.on = box.checked; sum(); });
    return el('li', null, el('label', null, box, el('span', 'grow', el('b', 'cut', l.liked ? 'Liked songs' : l.name), el('span', 'cut', `${count(l.songs.length)}: ${names}`))));
  }));
  setText($('#bringWhere'), `${from === 'Spotify' ? 'Names, artists and order come from Spotify, and nothing else. ' : ''}The music comes from Audius. A song without a match says so, and a wrong one can be swapped.`);
  sum();
}
function sum() {
  const on_ = found.filter(l => l.on), songs = on_.reduce((n, l) => n + l.songs.length, 0);
  setText($('#bringSum'), on_.length ? `${on_.length} ${lists_(on_.length)} with ${count(songs)}, just as they were.` : 'Tick the playlists you want to keep.');
  setText($('#bringKeep'), on_.length > 1 ? `Keep ${on_.length} playlists` : 'Keep this playlist');
  $('#bringKeep').disabled = $('#bringPlay').disabled = !on_.length;
  $('#bringPlay').hidden = on_.length !== 1;
  setText($('#bringPlay'), S.roomCode ? 'Keep it and play it here' : 'Keep it and play');
}
function keep() {
  const on_ = found.filter(l => l.on);
  const made = bringPlaylists(on_.map(l => ({ name: l.name, liked: l.liked, sp: l.sp, items: l.songs.map(toFind) })), from);
  dialog.close();
  return { on_, made };
}
$('#bringKeep').onclick = () => { const { on_: l, made } = keep(); if (l.length === 1 && made.length) emit('library:show', made[0].id); else go('library'); toast(l.length === 1 ? `“${l[0].name}” is in your library` : `${l.length} playlists are in your library`); };
$('#bringPlay').onclick = () => { const [l] = keep().on_; addSongs(l.songs.map(toFind), S.roomCode && !can('play') ? 'queue' : 'now'); };
$('#bringPick').onclick = () => $('#bringFile').click();
$('#bringFile').onchange = e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) take(files); };
$('#bringRead').onclick = () => { const [l] = readText($('#bringText').value); if (!l.songs.length) return say('Write one song on each line, like this: Tum Hi Ho - Arijit Singh'); $('#bringText').value = ''; show([l], 'paste'); };

// ---------- straight from Spotify, for the few people it allows ----------
const visit = returned(); // before anything else looks at the address
configReady.then(c => {
  $('#bringSpotify').hidden = !c.spotify;
  if (visit) arrive(visit);
});
$('#bringConnect').onclick = async () => { $('#bringConnect').disabled = true; location.href = await spotifyLink(); };
window.addEventListener('pageshow', () => { $('#bringConnect').disabled = false; });
async function arrive({ error, ...pass }) {
  if (error === '') return; // they said no at Spotify
  open({ note: error || 'Reading your playlists from Spotify…' });
  $('#bringHow').open = false;
  if (error) return;
  $('#bringStart').hidden = true;
  try {
    const { lists, closed } = await readSpotify(pass, say);
    if (!lists.length) return open({ note: 'There are no songs in your Spotify playlists.' });
    show(lists, 'Spotify');
    if (closed) say(closed === 1 ? 'Spotify kept one playlist closed.' : `Spotify kept ${closed} playlists closed.`);
  } catch (e) { open({ note: e.message || 'Can’t reach Spotify. Try again.' }); $('#bringHow').open = !!e.guest; }
}

// ---------- dropping anything on the window ----------
let own = false, depth = 0;
const useful = dt => !own && [...(dt?.types || [])].some(t => ['Files', 'text/uri-list', 'text/plain'].includes(t));
const hint = yes => { $('#dropHere').hidden = !yes; if (!yes) depth = 0; };
document.addEventListener('dragstart', () => { own = true; });
document.addEventListener('dragend', () => { own = false; });
document.addEventListener('dragenter', e => { if (useful(e.dataTransfer)) { depth++; hint(true); } });
document.addEventListener('dragleave', () => { if (depth && --depth === 0) hint(false); });
document.addEventListener('dragover', e => { if (useful(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
document.addEventListener('drop', e => {
  const dt = e.dataTransfer, field = e.target.closest?.('input, textarea');
  if (!useful(dt)) return;
  const files = [...dt.files], text = (dt.getData('text/uri-list') || dt.getData('text/plain') || '').split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#')).join('\n');
  hint(false);
  if (field && !files.length) return; // words dropped into a field belong there
  e.preventDefault();
  if (files.length) return void take(files);
  takeText(text);
});
/** Links and lists that arrive as text. */
function takeText(text) {
  const lines = text.split('\n').filter(l => l.trim());
  if (!lines.length) return;
  if (lines.length === 1) return spotifyList(lines[0]) ? explainSpotify() : (dialog.open && dialog.close(), emit('search:for', lines[0]));
  if (lines.every(looksLikeLink)) return lines.some(l => /spotify/.test(l)) ? explainSpotify() : emit('search:for', lines[0]);
  const [l] = readText(text);
  if (l.songs.length) show([l], 'drop');
}

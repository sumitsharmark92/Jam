// Search: songs (Audius), stations, YouTube and pasted links, plus genres and languages to browse.
// Also takes links shared to OneMeet from other apps (installed on Android).
// Listens: view:change, app:ready, search:for (words or a link)
import './search.css';
import { $, $$, btn, confirmDialog, el, icon } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, alone, can, gameRunning, waiting } from '../../core/state.js';
import { ask } from '../../core/socket.js';
import { currentView, go, phone } from '../../core/views.js';
import { configReady } from '../../core/config.js';
import { toast } from '../../ui/toast.js';
import { store } from '../../utils/storage.js';
import { looksLikeLink, reelLink, roomCodeIn } from '../../utils/links.js';
import { silent, skeletonRows, songList } from '../songs/index.js';
import { explainSpotify, spotifyList } from '../bring/index.js';

const input = $('#searchInput'), out = $('#searchResults');
const cache = new Map();
let kind = 'all', timer, tubeTimer, latest = '';

// ---------- before you type: recent searches, languages, moods, genres ----------
const recent = () => store.json('jam:searches', []);
const remember = q => { if (q && !looksLikeLink(q)) store.set('jam:searches', JSON.stringify([q, ...recent().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 6))); };
const LANGUAGES = [['Hindi', 'हिन्दी', 'hi', '#ff7a1c'], ['Punjabi', 'ਪੰਜਾਬੀ', 'pa', '#22c55e'], ['Tamil', 'தமிழ்', 'ta', '#ff2fb0'], ['Telugu', 'తెలుగు', 'te', '#1fb6ff'], ['Bengali', 'বাংলা', 'bn', '#8f5cff'], ['Marathi', 'मराठी', 'mr', '#ff3b46'], ['Malayalam', 'മലയാളം', 'ml', '#17b890'], ['Kannada', 'ಕನ್ನಡ', 'kn', '#ffb01f'], ['Gujarati', 'ગુજરાતી', 'gu', '#3d74ff'], ['English', 'English', 'en', '#cfd3e6']];
const MOODS = [['Party', 'mood:party', 'party'], ['Chill', 'mood:chill', 'rain'], ['Romance', 'mood:romance', 'late'], ['Focus', 'mood:focus', 'morning'], ['Heartbreak', 'mood:sad', 'night']];
const GENRES = [['Trending', 'trending'], ['Desi', 'desi'], ['Lo-fi', 'genre:lofi'], ['Hip-hop', 'genre:hiphop'], ['Pop', 'genre:pop'], ['Rock', 'genre:rock'], ['Electronic', 'genre:electronic'], ['House', 'genre:house'], ['R&B and soul', 'genre:rnb'], ['Ambient', 'genre:ambient'], ['Jazz', 'genre:jazz'], ['Acoustic', 'genre:acoustic'], ['Techno', 'genre:techno'], ['World', 'genre:world']];
const FEW = 6; // the rest come out with a tap on "More"
function language([name, text, lang, colour]) {
  const b = btn('sign', '', () => openShelf(name, `radio:${name.toLowerCase()}`)), t = el('b', null, text);
  t.lang = lang; b.style.setProperty('--tile', colour); b.append(t); if (name !== text) b.append(' ', el('span', null, name)); b.append(el('span', 'sr', ' radio'));
  return b;
}
function kinds() {
  const chips = GENRES.map(([name, shelf]) => btn('chip', name, () => openShelf(name, shelf))), box = el('div', 'chips', ...chips.slice(0, FEW));
  const more = btn('chip', 'More', () => { more.replaceWith(...chips.slice(FEW)); chips[FEW].focus({ preventScroll: true }); }, { icon: 'down', small: true });
  box.append(more);
  return box;
}
function mood([name, shelf, pic]) { const b = btn('mood', '', () => openShelf(name, shelf)); b.append(el('b', null, name)); b.style.backgroundImage = `url(/stage/mood-${pic}.webp)`; return b; }
function drawStart() {
  if (S.offline) return $('#searchStart').replaceChildren(empty('No internet here', 'Play the songs that are on your phones.', btn('btn primary', 'Pick songs from this phone', () => emit('files:pick'))));
  const box = $('#searchStart'), list = recent();
  box.replaceChildren(
    ...(list.length ? [el('div', null, el('h2', null, 'Searched lately'), el('ul', null, ...list.map(q => {
      const li = el('li', 'recent-q');
      li.append(btn('', el('span', 'cut', q), () => { input.value = q; run(q); }, { icon: 'search' }), btn('icon', '', () => { store.set('jam:searches', JSON.stringify(recent().filter(x => x !== q))); drawStart(); }, { icon: 'x', aria: `Forget ${q}` }));
      return li;
    })))] : []),
    el('div', null, el('h2', null, 'Moods'), el('div', 'strip moods', ...MOODS.map(mood))),
    el('div', null, el('h2', null, 'Kinds of music'), kinds()),
    el('div', null, el('h2', null, 'Radio in your language'), el('div', 'signs', ...LANGUAGES.map(language))),
  );
}
async function openShelf(name, shelf) {
  latest = shelf;
  clearTimeout(tubeTimer);
  const [group, detail] = shelf.split(':');
  const title = group === 'radio' ? `${name} radio` : detail && group === 'mood' ? `${name} songs` : name;
  show(section(title, skeletonRows(8)));
  $('#searchStart').hidden = true;
  $('#searchClear').hidden = false;
  $('#view').scrollTop = 0;
  try {
    const r = await (await fetch(`/api/browse?shelf=${encodeURIComponent(shelf)}`)).json();
    if (latest !== shelf) return;
    if (!r.ok) throw new Error(r.error);
    show(r.items.length ? section(title, LOCKED(), songList(r.items, { playAll: group !== 'radio' })) : empty('Nothing on this shelf today', 'Try another one.'));
  } catch { if (latest === shelf) show(empty('That didn’t load', 'Check your connection.', btn('btn small', 'Try again', () => openShelf(name, shelf)))); }
}

// ---------- results ----------
// Songs and stations come at once. YouTube is asked by itself, a moment later: its free searches are few, so it waits
// until you stop typing, and its answers are kept for a week for everybody.
const show = (...nodes) => out.replaceChildren(...nodes.filter(Boolean));
const section = (title, ...body) => el('section', null, el('h2', null, title), ...body);
/** Said once for the whole list: does it go on when the phone is locked? */
const LOCKED = () => el('p', 'plays', icon('lock', 's'), 'Keeps playing with your phone locked'), SCREEN = () => el('p', 'plays needs-screen', icon('eye', 's'), 'Needs the screen on');
const empty = (title, text, action) => el('div', 'empty', el('b', null, title), el('p', null, text), action || null);
const watchLink = q => { const a = el('a', 'btn small', icon('youtube', 's'), 'Find it on YouTube'); a.href = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
const tubeOn = () => !!S.config.sources.youtube;
const norm = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Did Audius have the song they meant? Then it comes first, because it plays with the phone locked. */
const sure = (q, songs = []) => { const w = norm(q).match(/[\p{L}\p{N}]+/gu) || []; return w.length > 0 && songs.slice(0, 3).some(t => { const has = norm(`${t.title} ${t.author}`); return w.every(x => has.includes(x)); }); };
let now = { q: '', main: null, tube: null }; // each: null (not asked), 'busy', 'failed', or its results

function youtube() {
  const { q, tube } = now;
  if (tube === 'busy') return section('YouTube', el('p', 'looking', el('span', 'spinner'), 'Looking on YouTube…'));
  if (Array.isArray(tube?.videos) && tube.videos.length) return section('YouTube', SCREEN(), songList(kind === 'all' ? tube.videos.slice(0, 10) : tube.videos, {}));
  if (!tube && tubeOn()) return null;
  const used = tubeOn() && (tube === 'failed' || tube?.down?.includes('videos'));
  return section('YouTube', el('div', 'linkcard', el('p', 'muted', !tubeOn() ? 'Copy a video’s link on YouTube and paste it here to add it.' : used ? 'YouTube’s free searches are used up for today. You can still add any video: copy its link on YouTube and paste it here.' : `YouTube has nothing for “${q}”.`), !tubeOn() || used ? watchLink(q) : null));
}
function draw() {
  const { q, main } = now, parts = [], r = typeof main === 'object' && main || {};
  const add = (title, list, rows) => { if (list?.length) parts.push(section(title, LOCKED(), songList(rows ? list.slice(0, rows) : list, {}))); };
  if (kind === 'videos') return show(youtube() || skeletonRows(8));
  if (main === 'busy') return show(skeletonRows(8));
  const first = sure(q, r.songs), tube = kind === 'all' ? youtube() : null;
  if (tube && !first) parts.push(tube);
  add('Songs', r.songs, kind === 'all' ? 8 : 0);
  if (tube && first) parts.push(tube);
  add('Radio', r.radio, kind === 'all' ? 4 : 0);
  if (main === 'failed') parts.unshift(empty('Search didn’t work', 'Check your connection.', btn('btn small', 'Try again', () => run(q, { force: true }))));
  else if (r.error) parts.unshift(empty('Search didn’t work', r.error, btn('btn small', 'Try again', () => run(q, { force: true }))));
  else if (!r.songs?.length && !r.radio?.length && !(now.tube === 'busy' || now.tube?.videos?.length)) parts.unshift(r.down?.length ? empty('Part of search is down', 'Some music sources aren’t answering. Try again in a minute.', btn('btn small', 'Try again', () => run(q, { force: true }))) : empty(`Nothing found for “${q}”`, 'Try fewer words, the artist’s name, or paste a link.'));
  show(...parts);
}
/** One request, kept for five minutes. */
async function get(params) {
  const key = String(new URLSearchParams(params)), hit = cache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.r;
  const r = await (await fetch(`/api/search?${key}`)).json();
  if (r.ok && !r.down?.length) cache.set(key, { at: Date.now(), r });
  return r;
}
/** `typing`: still writing, so YouTube waits a little longer and leaves the day's last searches to people who press Enter. */
async function run(q, { force = false, typing = false } = {}) {
  q = q.trim().replace(/\s+/g, ' ');
  clearTimeout(timer); clearTimeout(tubeTimer);
  if (!q) return reset();
  if (looksLikeLink(q)) return linkCard(q);
  if (force) cache.clear();
  if (!typing) remember(q);
  const key = `${kind}|${q.toLowerCase()}`, mine = () => latest === key, ask = q.toLowerCase();
  if (latest === key && !force && now.tube) return;
  const same = latest === key && !force; // the same words, now with Enter: only YouTube is still missing
  latest = key;
  $('#searchStart').hidden = true;
  if (!same) now = { q, main: kind === 'videos' ? null : 'busy', tube: null };
  const tube = async () => {
    if (!mine() || !tubeOn() || !['all', 'videos'].includes(kind)) return;
    now.tube = 'busy'; if (now.main !== 'busy') draw();
    let r;
    try { r = await get({ kind: 'videos', q: ask, ...(typing ? { typed: 1 } : {}) }); } catch { r = 'failed'; }
    if (!mine()) return;
    now.tube = r?.ok ? r : r === 'failed' ? r : { videos: [], down: ['videos'] };
    if (now.main !== 'busy') draw();
  };
  if (typing) tubeTimer = setTimeout(tube, 800); else tube();
  if (kind === 'videos' || same) return draw();
  draw();
  let r;
  try { r = await get({ kind, q: ask, videos: 0 }); } catch { r = 'failed'; }
  if (!mine()) return; // a newer search started
  now.main = r;
  draw();
}
out.addEventListener('click', e => { if (e.target.closest('.song')) remember(input.value.trim()); }); // it found something: worth keeping

// ---------- pasted links ----------
function linkCard(q) {
  const code = roomCodeIn(q);
  latest = q;
  $('#searchStart').hidden = true;
  if (code) return show(el('div', 'linkcard', el('b', null, `That’s an invite to room ${code}`), btn('btn primary', 'Open the invite', () => emit('join:open', code))));
  if (reelLink(q)) return show(el('div', 'linkcard', el('b', null, 'That’s a reel'), el('p', 'muted', S.roomCode ? 'Everyone in the room will see it.' : 'Watch it together with friends in a room.'), el('div', 'row', btn('btn primary', S.roomCode ? 'Watch it together' : 'Start a room with it', () => { emit('reels:share', reelLink(q)); input.value = ''; reset(); }, { icon: 'reels' }), /shorts\//.test(q) ? btn('btn', 'Add to queue', () => sendLink(q, 'queue'), { icon: 'plus' }) : null)));
  if (spotifyList(q)) return show(el('div', 'linkcard', el('b', null, 'That’s a Spotify playlist'), el('p', 'muted', 'Spotify doesn’t let other apps read it from the link. Its own file brings all your playlists at once.'), btn('btn primary', 'Show me how', explainSpotify)));
  const play = can('play') || !S.roomCode;
  const box = el('div', 'linkcard', el('b', null, 'Add this link'), el('span', 'muted cut', q),
    el('div', 'row', play ? btn('btn primary', S.roomCode ? 'Play now' : 'Start a room with it', () => sendLink(q, 'now'), { icon: 'play' }) : null, S.roomCode ? btn(`btn${play ? '' : ' primary'}`, 'Add to queue', () => sendLink(q, 'queue'), { icon: 'plus' }) : null));
  show(box);
}
async function sendLink(url, mode) {
  const send = async () => {
    const quiet = mode === 'now' && silent(), r = await ask('song:add', { url, mode });
    if (!r?.ok) {
      if (r?.page === 'share') { if (await confirmDialog({ title: 'Watch it together', text: r.error, yes: 'Share my screen' })) { go('room'); emit('screen:press'); } return; }
      toast(r?.error || 'Couldn’t add that link.', { ms: 6000 });
      if (r?.find) { go('search'); input.value = r.find; run(r.find); }
      return;
    }
    toast(r.pending ? 'Sent to the host to approve' : r.started ? `Playing “${r.title}”` : r.added > 1 ? `Added ${r.added} songs to the queue` : `Added “${r.title}” to the queue`);
    if (input.value === url) { input.value = ''; reset(); }
    if (r.started && quiet) go('room');
  };
  if (S.roomCode) return send();
  emit('room:create', { then: send });
}

function reset() { latest = ''; clearTimeout(tubeTimer); out.replaceChildren(); $('#searchStart').hidden = false; $('#searchClear').hidden = !input.value; drawStart(); }
input.addEventListener('input', () => {
  $('#searchClear').hidden = !input.value;
  clearTimeout(timer);
  const q = input.value.trim();
  if (!q) return reset();
  if (looksLikeLink(q)) return linkCard(q);
  if (q.length >= 3) timer = setTimeout(() => run(q, { typing: true }), 420); // search as you type, once you pause
});
// A pasted link plays right away when that takes nobody's song. Otherwise the card asks: now, or in the queue.
input.addEventListener('paste', () => setTimeout(() => {
  const q = input.value.trim();
  if (!looksLikeLink(q) || roomCodeIn(q) || reelLink(q) || spotifyList(q)) return;
  if (!S.roomCode || (can('play') && !waiting() && !gameRunning() && (alone() || !S.room.media))) sendLink(q, 'now');
}));
$('#searchForm').addEventListener('submit', e => { e.preventDefault(); run(input.value); if (phone.matches) input.blur(); });
$('#searchClear').onclick = () => { input.value = ''; reset(); input.focus(); };
$('#searchKinds').addEventListener('click', e => {
  const b = e.target.closest('[data-kind]');
  if (!b) return;
  kind = b.dataset.kind;
  $$('#searchKinds .chip').forEach(c => c.setAttribute('aria-pressed', String(c === b)));
  if (input.value.trim()) run(input.value);
});
on('view:change', v => { if (v === 'search') { if (!input.value && !out.childElementCount) drawStart(); if (!phone.matches) input.focus({ preventScroll: true }); } });
configReady.then(() => { if (currentView() === 'search' && !input.value) drawStart(); });

// Shared from another app: "Share, OneMeet" on a YouTube video lands here, as /?title=…&text=…&url=… (the manifest says so).
// Browsers drop anything else that stands after the ?, so these are all there is to go by.
on('app:ready', () => {
  const p = new URLSearchParams(location.search), text = [p.get('url'), p.get('text'), p.get('title')].filter(Boolean).join(' ').trim();
  if (!text || p.has('room')) return;
  const link = text.match(/https?:\/\/\S+/)?.[0] || text;
  history.replaceState(history.state, '', '/');
  go('search');
  input.value = link;
  run(link);
});
// From a song's menu, or dropped on the window.
// A YouTube song that should go on while the phone does something else: the same words, but only songs that can.
on('search:songs', m => {
  const words = m.title.replace(/[([].*?[)\]]/g, ' ').split(/[|]/)[0].replace(/\b(official|video|lyrics?|full song|audio|hd|4k)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  go('search'); $('#searchKinds [data-kind="songs"]').click(); input.value = words; $('#searchClear').hidden = false; run(words);
});
on('search:for', words => { go('search'); input.value = words; $('#searchClear').hidden = false; run(words); });

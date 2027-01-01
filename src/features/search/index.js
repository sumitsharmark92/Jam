// Search: songs (Audius) and stations first, because they play with the phone locked. YouTube comes last, and every song from there
// says "Screen on" before anybody adds it; a Pocket room leaves it out. Plus pasted links, and things to browse.
// Also takes links shared to OneMeet from other apps (installed on Android).
// Listens: view:change, view:back, render, room:left, app:ready, search:for (words or a link), search:songs (a YouTube song to
//          find on Audius). Sends: join:open, reels:share, room:create, screen:press, files:pick, settings:open
import './search.css';
import { $, $$, btn, confirmDialog, el, icon } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, alone, can, gameRunning, waiting } from '../../core/state.js';
import { ask } from '../../core/socket.js';
import { currentView, go, pageOf, phone } from '../../core/views.js';
import { configReady } from '../../core/config.js';
import { toast } from '../../ui/toast.js';
import { store } from '../../utils/storage.js';
import { fromYouTube, looksLikeLink, reelLink, roomCodeIn } from '../../utils/links.js';
import { silent, skeletonRows, songList } from '../songs/index.js';
import { explainSpotify, spotifyList } from '../bring/index.js';
import { mine, shelves } from './shelves.js';

const input = $('#searchInput'), out = $('#searchResults'), page = pageOf('search');
const cache = new Map();
let kind = 'all', timer, tubeTimer, latest = '';
/** A Pocket room plays only what goes on with the phone locked, so YouTube isn't even asked there. */
const pocket = () => S.room?.settings.source === 'audio';
const tubeOn = () => !!S.config.sources.youtube && !pocket();

// ---------- before you type: recent searches, songs, moods, languages ----------
const recent = () => store.json('jam:searches', []);
const remember = q => { if (q && !looksLikeLink(q)) store.set('jam:searches', JSON.stringify([q, ...recent().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 6))); };
const LANGUAGES = [['Hindi', 'हिन्दी', 'hi'], ['Punjabi', 'ਪੰਜਾਬੀ', 'pa'], ['Tamil', 'தமிழ்', 'ta'], ['Telugu', 'తెలుగు', 'te'], ['Bengali', 'বাংলা', 'bn'], ['Marathi', 'मराठी', 'mr'], ['Malayalam', 'മലയാളം', 'ml'], ['Kannada', 'ಕನ್ನಡ', 'kn'], ['Gujarati', 'ગુજરાતી', 'gu'], ['English', 'English', 'en']];
const KINDS = [['Party', 'mood:party'], ['Chill', 'mood:chill'], ['Romance', 'mood:romance'], ['Focus', 'mood:focus'], ['Heartbreak', 'mood:sad'], ['Desi', 'desi'], ['Lo-fi', 'genre:lofi'], ['Hip-hop', 'genre:hiphop'],
  ['Pop', 'genre:pop'], ['Rock', 'genre:rock'], ['Electronic', 'genre:electronic'], ['House', 'genre:house'], ['R&B and soul', 'genre:rnb'], ['Ambient', 'genre:ambient'], ['Jazz', 'genre:jazz'], ['Acoustic', 'genre:acoustic'], ['Techno', 'genre:techno'], ['World', 'genre:world']];
const FEW = 8; // the rest come out with a tap on "More"
function language([name, text, lang]) {
  const b = btn('', '', () => openShelf(name, `radio:${name.toLowerCase()}`)), t = el('b', null, text);
  t.lang = lang;
  b.append(t, name === text ? el('span', null, 'Radio') : name, el('span', 'sr', ' radio'));
  return b;
}
function kinds() {
  const chips = KINDS.map(([name, shelf]) => btn('chip', name, () => openShelf(name, shelf))), box = el('div', 'chips moods', ...chips.slice(0, FEW));
  const more = btn('chip', 'More', () => { more.replaceWith(...chips.slice(FEW)); chips[FEW].focus({ preventScroll: true }); }, { icon: 'down', small: true });
  box.append(more);
  return box;
}
function drawStart() {
  const box = $('#searchStart'), list = recent();
  if (S.offline) return box.replaceChildren(empty('No internet here', 'Play the songs that are on your phones.', btn('btn primary', 'Pick songs from this phone', () => emit('files:pick'))));
  const { first, rest } = shelves();
  const key = (ic, name, run) => { const b = btn('', '', run); b.append(icon(ic), el('b', 'grow', name)); return b; };
  box.replaceChildren(...[
    list.length && el('section', null, el('h2', null, 'Searched lately'), el('ul', 'rows', ...list.map(q => {
      const li = el('li', 'recent-q');
      li.append(btn('', el('span', 'cut', q), () => { input.value = q; run(q); }, { icon: 'clock' }), btn('icon', '', () => { store.set('jam:searches', JSON.stringify(recent().filter(x => x !== q))); drawStart(); }, { icon: 'x', aria: `Forget ${q}` }));
      return li;
    }))),
    el('div', 'rows', key('library', 'Your songs and playlists', () => go('library')), key('file', 'Songs from this device', () => emit('files:pick'))),
    mine(),
    first,
    el('section', null, el('h2', null, 'Moods and kinds'), kinds()),
    el('section', null, el('h2', null, 'Radio in your language'), el('div', 'tongues', ...LANGUAGES.map(language))),
    ...rest,
  ].filter(Boolean));
}
/** One of them opens as a page of its own: Back leads here again. */
async function openShelf(name, shelf, { again = false } = {}) {
  if (!again) history.pushState({ view: 'search', shelf: [name, shelf], deep: true }, '');
  latest = shelf;
  clearTimeout(tubeTimer);
  const [group, detail] = shelf.split(':');
  const title = group === 'radio' ? `${name} radio` : detail && group === 'mood' ? `${name} songs` : name;
  show(section(title, skeletonRows(8)));
  $('#searchStart').hidden = true;
  $('#searchClear').hidden = false;
  page.scrollTop = 0;
  try {
    const r = await (await fetch(`/api/browse?shelf=${encodeURIComponent(shelf)}`)).json();
    if (latest !== shelf) return;
    if (!r.ok) throw new Error(r.error);
    show(r.items.length ? section(title, LOCKED(), songList(r.items, { playAll: group !== 'radio' })) : empty('Nothing on this shelf today', 'Try another one.'));
  } catch { if (latest === shelf) show(empty('That didn’t load', 'Check your connection.', btn('btn small', 'Try again', () => openShelf(name, shelf, { again: true })))); }
}

// ---------- results ----------
// Songs and stations come at once. YouTube is asked by itself, a moment later: its free searches are few, so it waits
// until you stop typing, and its answers are kept for a week for everybody.
const show = (...nodes) => out.replaceChildren(...nodes.filter(Boolean));
const section = (title, ...body) => el('section', null, el('h2', null, title), ...body.filter(Boolean));
/** Said once for the whole list. */
const LOCKED = () => el('p', 'plays', icon('lock'), 'Keeps playing with your phone locked'), SCREEN = () => el('p', 'plays', icon('eye'), 'Plays only while the screen is on');
const empty = (title, text, action) => el('div', 'empty', el('b', null, title), el('p', null, text), action || null);
const watchLink = q => { const a = el('a', 'btn small', icon('youtube', 's'), 'Find it on YouTube'); a.href = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
const inSettings = () => S.isCtl && btn('link', 'Room settings', () => emit('settings:open'));
let now = { q: '', main: null, tube: null }; // each: null (not asked), 'busy', 'failed', or its results

function youtube() {
  const { q, tube } = now;
  if (pocket()) return el('p', 'muted', 'This is a Pocket room: only songs that play with the phone locked, so YouTube is left out. ', inSettings() || '');
  if (tube === 'busy') return section('YouTube', el('p', 'looking', el('span', 'spinner'), 'Looking on YouTube…'));
  if (Array.isArray(tube?.videos) && tube.videos.length) return section('YouTube', SCREEN(), songList(kind === 'all' ? tube.videos.slice(0, 10) : tube.videos, {}));
  if (!tube && tubeOn()) return null;
  const used = tubeOn() && (tube === 'failed' || tube?.down?.includes('videos'));
  return section('YouTube', el('p', 'muted', !tubeOn() ? 'Copy a video’s link on YouTube and paste it here to add it.' : used ? 'YouTube’s free searches are used up for today. You can still add any video: copy its link on YouTube and paste it here.' : `YouTube has nothing for “${q}”.`), !tubeOn() || used ? el('div', 'lib-acts', watchLink(q)) : null);
}
function draw() {
  const { q, main } = now, parts = [], r = typeof main === 'object' && main || {}, all = kind === 'all';
  if (kind === 'videos') return show(youtube() || skeletonRows(8));
  if (main === 'busy') return show(skeletonRows(8));
  const add = (title, list, rows) => { if (list?.length) parts.push(section(title, LOCKED(), songList(rows ? list.slice(0, rows) : list, {}))); };
  add('Songs', r.songs, all ? 8 : 0);
  add('Radio', r.radio, all ? 4 : 0);
  const again = btn('btn small', 'Try again', () => run(q, { force: true })), tube = all ? youtube() : null, videos = all && (now.tube === 'busy' || now.tube?.videos?.length);
  if (main === 'failed' || r.error) parts.unshift(empty('Search didn’t work', r.error || 'Check your connection.', again));
  else if (!parts.length && r.down?.length) parts.push(empty('Part of search is down', 'Audius or the radio isn’t answering. Try again in a minute.', again));
  else if (!parts.length && videos) parts.push(el('p', 'muted', `Audius and the radio have nothing for “${q}”.`)); // said before YouTube is offered instead
  else if (!parts.length) parts.push(empty(`Nothing found for “${q}”`, 'Try fewer words, the artist’s name, or paste a link.'));
  show(...parts, tube);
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
  const key = `${kind}|${q.toLowerCase()}`, mine_ = () => latest === key, words = q.toLowerCase();
  if (latest === key && !force && (now.tube || pocket())) return;
  const same = latest === key && !force; // the same words, now with Enter: only YouTube is still missing
  latest = key;
  $('#searchStart').hidden = true;
  if (!same) { now = { q, main: kind === 'videos' ? null : 'busy', tube: null }; page.scrollTop = 0; }
  const tube = async () => {
    if (!mine_() || !tubeOn() || !['all', 'videos'].includes(kind)) return;
    now.tube = 'busy'; if (now.main !== 'busy') draw();
    let r;
    try { r = await get({ kind: 'videos', q: words, ...(typing ? { typed: 1 } : {}) }); } catch { r = 'failed'; }
    if (!mine_()) return;
    now.tube = r?.ok ? r : r === 'failed' ? r : { videos: [], down: ['videos'] };
    if (now.main !== 'busy') draw();
  };
  if (typing) tubeTimer = setTimeout(tube, 800); else tube();
  if (kind === 'videos' || same) return draw();
  draw();
  let r;
  try { r = await get({ kind, q: words, videos: 0 }); } catch { r = 'failed'; }
  if (!mine_()) return; // a newer search started
  now.main = r;
  draw();
}
out.addEventListener('click', e => { if (e.target.closest('.song')) remember(input.value.trim()); }); // it found something: worth keeping

// ---------- pasted links ----------
const card = (title, text, ...keys) => show(el('div', 'linkcard', el('b', null, title), text && el('p', 'muted', text), el('div', 'row', ...keys.filter(Boolean))));
function linkCard(q) {
  const code = roomCodeIn(q), reel = reelLink(q), inRoom = !!S.roomCode, play = can('play') || !inRoom;
  latest = q;
  $('#searchStart').hidden = true;
  if (code) return card(`That’s an invite to room ${code}`, '', btn('btn primary', 'Open the invite', () => emit('join:open', code)));
  if (spotifyList(q)) return card('That’s a Spotify playlist', 'Spotify doesn’t let other apps read it from the link. Its own file brings all your playlists at once.', btn('btn primary', 'Show me how', explainSpotify));
  if (fromYouTube(q) && pocket()) return card('That’s a YouTube video', 'This is a Pocket room: only songs that play with the phone locked. YouTube needs the screen on.', inSettings());
  if (reel) return card('That’s a reel', inRoom ? 'Everyone in the room will see it.' : 'Watch it together with friends in a room.', btn('btn primary', inRoom ? 'Watch it together' : 'Start a room with it', () => { emit('reels:share', reel); input.value = ''; reset(); }, { icon: 'reels' }), /shorts\//.test(q) && inRoom && btn('btn', 'Add to queue', () => sendLink(q, 'queue'), { icon: 'plus' }));
  const keys = [play && btn('btn primary', inRoom ? 'Play now' : 'Start a room with it', () => sendLink(q, 'now'), { icon: 'play' }), inRoom && btn(`btn${play ? '' : ' primary'}`, 'Add to queue', () => sendLink(q, 'queue'), { icon: 'plus' })];
  if (!fromYouTube(q)) return show(el('div', 'linkcard', el('b', null, 'Add this link'), el('span', 'muted cut', q), el('div', 'row', ...keys.filter(Boolean))));
  show(el('div', 'linkcard', el('b', null, 'A YouTube video'), el('p', 'sub row muted', el('span', 'tag needs-screen', icon('eye'), 'Screen on'), 'It stops when a phone is locked.'), el('div', 'row', ...keys.filter(Boolean))));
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
// A pasted link plays right away when that takes nobody's song. YouTube says first that it needs the screen on, and then it's one tap.
input.addEventListener('paste', () => setTimeout(() => {
  const q = input.value.trim();
  if (!looksLikeLink(q) || roomCodeIn(q) || fromYouTube(q) || reelLink(q) || spotifyList(q)) return;
  if (!S.roomCode || (can('play') && !waiting() && !gameRunning() && (alone() || !S.room.media))) sendLink(q, 'now');
}));
$('#searchForm').addEventListener('submit', e => { e.preventDefault(); run(input.value); if (phone.matches) input.blur(); });
$('#searchClear').onclick = () => { input.value = ''; if (history.state?.shelf) return history.back(); reset(); input.focus(); };
function pick(which) {
  kind = which;
  $$('#searchKinds .chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.kind === which)));
  if (input.value.trim()) run(input.value);
}
$('#searchKinds').addEventListener('click', e => { const b = e.target.closest('[data-kind]'); if (b) pick(b.dataset.kind); });
/** A Pocket room has no YouTube to choose. */
function drawKinds() {
  const chip = $('#searchKinds [data-kind="videos"]');
  if (chip.hidden === pocket()) return;
  chip.hidden = pocket();
  latest = '';
  if (pocket() && kind === 'videos') pick('all'); else if (input.value.trim() && !looksLikeLink(input.value)) run(input.value);
}
on('render', drawKinds);
on('room:left', drawKinds);
on('view:change', v => {
  if (v !== 'search') return;
  const shelf = history.state?.shelf;
  if (shelf) { if (latest !== shelf[1]) openShelf(...shelf, { again: true }); } else if (!input.value) reset();
  if (!phone.matches) input.focus({ preventScroll: true });
});
on('view:back', s => { if (currentView() !== 'search') return; if (s.shelf) openShelf(...s.shelf, { again: true }); else { input.value = ''; reset(); } });
configReady.then(() => { if (currentView() === 'search' && !input.value && !latest) drawStart(); });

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
const look = words => { go('search'); input.value = words; $('#searchClear').hidden = false; run(words); };
// A YouTube song that should go on while the phone does something else: the same words, but only songs that can.
on('search:songs', m => {
  kind = 'songs'; pick('songs');
  look(m.title.replace(/[([].*?[)\]]/g, ' ').split(/[|]/)[0].replace(/\b(official|video|lyrics?|full song|audio|hd|4k)\b/gi, ' ').replace(/\s+/g, ' ').trim());
});
// From a song's menu, or dropped on the window.
on('search:for', look);

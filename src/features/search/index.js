// Search: songs (Audius), stations, YouTube and pasted links, plus genres and languages to browse.
// Also takes links shared to Humtaal from other apps (installed on Android).
// Listens: view:change, app:ready
import './search.css';
import { $, $$, btn, el, icon } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { ask } from '../../core/socket.js';
import { currentView, go, phone } from '../../core/views.js';
import { configReady } from '../../core/config.js';
import { toast } from '../../ui/toast.js';
import { store } from '../../utils/storage.js';
import { looksLikeLink, roomCodeIn } from '../../utils/links.js';
import { emit } from '../../core/bus.js';
import { skeletonRows, songList } from '../songs/index.js';

const input = $('#searchInput'), out = $('#searchResults');
const cache = new Map();
let kind = 'all', timer, latest = '';

// ---------- before you type: recent searches, moods, languages, genres ----------
const recent = () => store.json('jam:searches', []);
const remember = q => store.set('jam:searches', JSON.stringify([q, ...recent().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 6)));
const BROWSE = [
  ['Radio by language', [['Hindi', 'radio:hindi', 35], ['Punjabi', 'radio:punjabi', 85], ['Tamil', 'radio:tamil', 150], ['Telugu', 'radio:telugu', 200], ['Bengali', 'radio:bengali', 265], ['Marathi', 'radio:marathi', 320], ['Malayalam', 'radio:malayalam', 175], ['Kannada', 'radio:kannada', 60], ['Gujarati', 'radio:gujarati', 15], ['English', 'radio:english', 240]]],
  ['Moods', [['Party', 'mood:party', 350], ['Chill', 'mood:chill', 190], ['Romance', 'mood:romance', 5], ['Focus', 'mood:focus', 230], ['Heartbreak', 'mood:sad', 280]]],
  ['Genres', [['Trending', 'trending', 78], ['Desi', 'desi', 40], ['Lo-fi', 'genre:lofi', 300], ['Hip-hop', 'genre:hiphop', 20], ['Electronic', 'genre:electronic', 255], ['House', 'genre:house', 330], ['Pop', 'genre:pop', 355], ['Rock', 'genre:rock', 130], ['R&B and soul', 'genre:rnb', 290], ['Ambient', 'genre:ambient', 205], ['Jazz', 'genre:jazz', 55], ['Acoustic', 'genre:acoustic', 100], ['Techno', 'genre:techno', 270], ['World', 'genre:world', 165]]],
];
function drawStart() {
  if (S.offline) return $('#searchStart').replaceChildren(empty('No internet here', 'Play the songs that are on your phones.', btn('btn primary', 'Pick songs from this phone', () => emit('files:pick'))));
  const box = $('#searchStart'), list = recent();
  box.replaceChildren(
    ...(list.length ? [el('div', null, el('h2', null, 'Searched lately'), el('ul', null, ...list.map(q => {
      const li = el('li', 'recent-q');
      li.append(btn('', el('span', 'cut', q), () => { input.value = q; run(q); }, { icon: 'search' }), btn('icon', '', () => { store.set('jam:searches', JSON.stringify(recent().filter(x => x !== q))); drawStart(); }, { icon: 'x', aria: `Forget ${q}` }));
      return li;
    })))] : []),
    ...BROWSE.map(([title, tiles]) => el('div', null, el('h2', null, title), el('div', 'tiles', ...tiles.map(([name, shelf, hue]) => { const b = btn('tile', name, () => openShelf(name, shelf)); b.style.setProperty('--th', hue); return b; })))),
  );
}
async function openShelf(name, shelf) {
  latest = shelf;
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
    show(r.items.length ? section(title, songList(r.items, { playAll: group !== 'radio' })) : empty('Nothing on this shelf today', 'Try another one.'));
  } catch { if (latest === shelf) show(empty('That didn’t load', 'Check your connection.', btn('btn small', 'Try again', () => openShelf(name, shelf)))); }
}

// ---------- results ----------
const show = (...nodes) => out.replaceChildren(...nodes.filter(Boolean));
const section = (title, ...body) => el('section', null, el('h2', null, title), ...body);
const empty = (title, text, action) => el('div', 'empty', el('b', null, title), el('p', null, text), action || null);
const watchLink = q => { const a = el('a', 'btn small', icon('search', 's'), 'Find it on YouTube'); a.href = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
const youtubeHelp = (q, down) => el('div', 'linkcard', el('p', 'muted', S.config.sources.youtube && !down ? 'No videos found.' : `${down ? 'YouTube’s free searches are used up for now. ' : ''}Copy a video’s link on YouTube and paste it here to add it.`), watchLink(q));

function draw(q, r) {
  const only = kind !== 'all';
  const parts = [];
  const add = (title, list, rows) => { if (list?.length) parts.push(section(title, songList(rows ? list.slice(0, rows) : list, {}))); };
  add('Songs', r.songs, only ? 0 : 8);
  add('Radio', r.radio, only ? 0 : 4);
  add('YouTube', r.videos, only ? 0 : 8);
  if (!r.videos?.length && (kind === 'all' || kind === 'videos')) parts.push(section('YouTube', youtubeHelp(q, r.down?.includes('videos'))));
  if (kind !== 'videos' && !r.songs?.length && !r.radio?.length) parts.unshift(r.down?.some(d => d !== 'videos') ? empty('Part of search is down', 'Some music sources aren’t answering. Try again in a minute.', btn('btn small', 'Try again', () => run(q, true))) : empty(`Nothing found for “${q}”`, 'Try fewer words, the artist’s name, or paste a link.'));
  show(...parts);
}
async function run(q, force = false) {
  q = q.trim();
  clearTimeout(timer);
  if (!q) return reset();
  if (looksLikeLink(q)) return linkCard(q);
  const key = `${kind}|${q.toLowerCase()}`;
  latest = key;
  $('#searchStart').hidden = true;
  const hit = cache.get(key);
  if (hit && !force && Date.now() - hit.at < 5 * 60000) return draw(q, hit.r);
  show(skeletonRows(8));
  try {
    const r = await (await fetch(`/api/search?kind=${kind}&q=${encodeURIComponent(q)}`)).json();
    if (latest !== key) return; // a newer search started
    if (!r.ok) return show(empty('Search didn’t work', r.error, btn('btn small', 'Try again', () => run(q, true))));
    if (!r.down?.length) cache.set(key, { at: Date.now(), r });
    remember(q);
    draw(q, r);
  } catch { if (latest === key) show(empty('Search didn’t work', 'Check your connection.', btn('btn small', 'Try again', () => run(q, true)))); }
}

// ---------- pasted links ----------
function linkCard(q) {
  const code = roomCodeIn(q);
  latest = q;
  $('#searchStart').hidden = true;
  if (code) return show(el('div', 'linkcard', el('b', null, `That’s an invite to room ${code}`), btn('btn primary', 'Open the invite', () => emit('join:open', code))));
  const play = S.isCtl || !S.roomCode;
  const box = el('div', 'linkcard', el('b', null, 'Add this link'), el('span', 'muted cut', q),
    el('div', 'row', play ? btn('btn primary', S.roomCode ? 'Play now' : 'Start a room with it', () => sendLink(q, 'now'), { icon: 'play' }) : null, S.roomCode ? btn(`btn${play ? '' : ' primary'}`, 'Add to queue', () => sendLink(q, 'queue'), { icon: 'plus' }) : null));
  show(box);
}
async function sendLink(url, mode) {
  const send = async () => {
    const r = await ask('song:add', { url, mode });
    if (!r?.ok) {
      toast(r?.error || 'Couldn’t add that link.', { ms: 6000 });
      if (r?.find) { input.value = r.find; run(r.find); go('search'); }
      return;
    }
    toast(r.pending ? 'Sent to the host to approve' : r.started ? `Playing “${r.title}”` : r.added > 1 ? `Added ${r.added} songs to the queue` : `Added “${r.title}” to the queue`);
    if (input.value === url) { input.value = ''; reset(); }
  };
  if (S.roomCode) return send();
  emit('room:create', { then: send });
}

function reset() { latest = ''; out.replaceChildren(); $('#searchStart').hidden = false; $('#searchClear').hidden = !input.value; drawStart(); }
input.addEventListener('input', () => {
  $('#searchClear').hidden = !input.value;
  clearTimeout(timer);
  const q = input.value.trim();
  if (!q) return reset();
  if (looksLikeLink(q)) return linkCard(q);
  if (q.length >= 3) timer = setTimeout(() => run(q), 420); // search as you type, once you pause
});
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

// Shared from another app: "Share, Humtaal" on a YouTube video lands here, as /?title=…&text=…&url=… (the manifest says so).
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

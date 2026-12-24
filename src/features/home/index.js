// Home: start or join a room, rooms you know, open rooms, and shelves of music that starts with one tap.
// Listens: app:ready, view:change, room:entered, room:left, room:error, me:change
import './home.css';
import { $, btn, el } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { configReady } from '../../core/config.js';
import { mayJoin } from '../../core/account.js';
import { socket } from '../../core/socket.js';
import { currentView } from '../../core/views.js';
import { cover } from '../../ui/art.js';
import { face } from '../../ui/faces.js';
import { recentRooms } from '../../utils/storage.js';
import { isAndroid, roomCodeIn } from '../../utils/links.js';
import { inApp } from '../../utils/android.js';
import { changed } from '../../utils/changed.js';
import { songCard, skeletonCards } from '../songs/index.js';
import { library } from '../library/store.js';
import { partyFor } from '../party/store.js';

const say = text => { $('#homeError').textContent = text; };

// ---------- start and join ----------
$('#startBtn').onclick = () => { say(''); $('#startBtn').disabled = true; emit('room:create', {}); };
$('#codeForm').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('#codeInput').value;
  const code = roomCodeIn(v) || v.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) { say('Room codes have 6 letters and numbers.'); return $('#codeInput').focus(); }
  say('');
  emit('join:open', code);
});
$('#codeInput').addEventListener('input', () => { const c = roomCodeIn($('#codeInput').value); if (c) $('#codeInput').value = c; });
const ready = () => { $('#startBtn').disabled = false; };
on('room:entered', ready);
on('room:error', ({ message, code }) => { ready(); if (!code) say(message); });

// ---------- shelves ----------
const hour = new Date().getHours();
const mood = hour < 11 ? ['mood:chill', 'An easy start'] : hour < 17 ? ['mood:focus', 'In the background while you work'] : hour < 22 ? ['mood:party', 'Turn it up'] : ['mood:romance', 'Late and slow'];
const SHELVES = [
  ['trending', 'Trending this week'],
  ['radio:bollywood', 'Bollywood, live on the radio', 'stations'],
  ['desi', 'Desi beats, covers and mashups'],
  [mood[0], mood[1]],
  ['radio:punjabi', 'Punjabi radio', 'stations'],
  ['genre:lofi', 'Lo-fi'],
  ['radio:tamil', 'Tamil radio', 'stations'],
  ['genre:electronic', 'Electronic'],
  ['radio:india', 'More stations from India', 'stations'],
  ['genre:hiphop', 'Hip-hop'],
];
async function load(shelf) {
  try {
    const r = await (await fetch(`/api/browse?shelf=${encodeURIComponent(shelf)}`)).json();
    return r.ok ? r.items : null;
  } catch { return null; }
}
function shelfBox([id, title, cls = '']) {
  const strip = el('ul', `strip ${cls}`, ...skeletonCards());
  const box = el('section', 'shelf', el('div', 'shelf-head', el('h2', null, title)), strip);
  const fill = async () => {
    strip.classList.add('arriving');
    const items = await load(id);
    strip.classList.remove('arriving');
    if (items?.length) return strip.replaceChildren(...items.slice(0, 24).map(songCard));
    if (items) return box.remove(); // nothing on this shelf today
    strip.replaceChildren(el('li', 'empty', el('span', null, 'This shelf didn’t load.'), btn('btn small', 'Try again', () => { strip.replaceChildren(...skeletonCards()); fill(); })));
  };
  // Shelves load as you get close to them.
  const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); fill(); } }, { root: $('#view'), rootMargin: '500px' });
  io.observe(box);
  return box;
}
function drawShelves() {
  if ($('#shelves').childElementCount) return;
  $('#shelves').replaceChildren(...SHELVES.map(shelfBox));
}
function drawYours() {
  // Your own music first, once there is some.
  const { liked, history } = library();
  const mine = history.length >= 4 ? ['Played lately', history] : liked.length >= 4 ? ['Your liked songs', liked] : null;
  if (!changed('home-mine', mine ? [mine[0], mine[1].slice(0, 20).map(t => t.ref)] : null)) return;
  document.getElementById('mineShelf')?.remove();
  if (!mine) return;
  const box = el('section', 'shelf', el('div', 'shelf-head', el('h2', null, mine[0])), el('ul', 'strip', ...mine[1].slice(0, 20).map(songCard)));
  box.id = 'mineShelf';
  $('#shelves').prepend(box);
}

// ---------- rooms ----------
function roomCard({ code, name, line, art, title }) {
  return el('li', 'room-card', cover({ title: title || name, author: name, art }), el('span', 'grow', el('b', 'cut', name), el('span', 'cut', line)), btn('hit', '', () => emit('join:open', code), { aria: `Go to ${name}` }));
}
function drawRecent() {
  const list = recentRooms().filter(r => r.code !== S.roomCode && !partyFor(r.code)).slice(0, 4);
  $('#roomsShelf').hidden = !list.length;
  $('#roomCards').replaceChildren(...list.map(r => roomCard({ ...r, name: r.name || r.code, line: `Code ${r.code}` })));
  // Ask who's there now, so the card says something useful.
  for (const r of list) socket.timeout(5000).emit('room:peek', { code: r.code }, (err, p) => {
    if (err || !p?.ok) return;
    const i = list.indexOf(r), old = $('#roomCards').children[i];
    if (!old) return;
    if (!p.exists) { old.querySelector('.grow span').textContent = 'This room has ended'; return; }
    old.replaceWith(roomCard({ code: r.code, name: p.name, art: p.now?.art, title: p.now?.title, line: p.people ? `${p.people} listening${p.now ? `, ${p.now.title}` : ''}` : p.now ? `Last played ${p.now.title}` : 'Nobody here yet' }));
  });
}
let liveTimer;
function drawLive() {
  clearTimeout(liveTimer);
  if (currentView() !== 'home' || document.hidden) return;
  liveTimer = setTimeout(drawLive, 30000);
  if (!socket.connected) return;
  socket.timeout(6000).emit('rooms:live', {}, (err, r) => {
    const list = (!err && r?.rooms || []).filter(x => x.code !== S.roomCode);
    $('#liveShelf').hidden = !list.length;
    if (changed('live', list.map(x => [x.code, x.onAir, x.people, x.now?.title, x.name]))) $('#liveCards').replaceChildren(...list.map(x => roomCard({ code: x.code, name: x.name, art: x.now?.art, title: x.now?.title, line: `${x.onAir ? 'On air, ' : ''}${x.people} listening${x.now ? `, ${x.now.title}` : ''}` })));
  });
}

// ---------- the hero: friends on one line ----------
const RIDERS = [['🦊', 'Asha', 'Asha’s phone is locked. Still playing.'], ['🐼', 'Kabir', 'Kabir is on the train.'], ['🦉', 'Meera', 'Meera lost signal for a moment.'], ['🎧', 'Dev', 'Dev is on his laptop.']];
let heroTimer;
function hero() {
  clearInterval(heroTimer);
  const known = recentRooms().length > 0 && mayJoin();
  $('#hero').hidden = known;
  if (known || currentView() !== 'home') return;
  const box = $('#heroLine');
  if (!box.childElementCount) {
    box.append(el('i', 'done'), ...RIDERS.map(([f, name], i) => { const r = el('span', 'rider', face({ face: f, name, pid: name + i })); r.style.setProperty('--i', i); return r; }), el('span', 'say', RIDERS[0][2]));
  }
  let t = 0;
  const riders = [...box.querySelectorAll('.rider')], line = box.querySelector('.say');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('calm');
  const step = () => {
    box.style.setProperty('--x', (26 + ((t * 0.55) % 62)) / 100);
    const act = Math.floor(t / 14) % RIDERS.length, lost = act === 2 && t % 14 < 7;
    line.textContent = act === 2 ? (lost ? RIDERS[2][2] : 'Meera is back, in the right spot.') : RIDERS[act][2];
    riders[2].classList.toggle('lost', lost);
    riders[2].style.setProperty('--lag', lost ? '-120px' : '0px');
    t++;
  };
  step();
  if (!calm) heroTimer = setInterval(step, 260);
}

$('#signUpBtn').onclick = () => emit('account:open', { step: 'up' });
$('#signInBtn').onclick = () => emit('account:open', { step: 'in' });
on('account:change', () => { ready(); if (currentView() === 'home') refresh(); });
const drawMe = () => $('#homeMe').replaceChildren(face({ name: S.profile?.name || S.myName || '?', face: S.myFace, photo: S.profile?.photo, pid: S.myPid }, 38));
$('#homeMe').onclick = () => emit('me:open');
on('me:change', drawMe);
function refresh() { if (currentView() !== 'home') return clearInterval(heroTimer); drawRecent(); drawLive(); drawYours(); hero(); }
on('view:change', refresh);
on('room:left', refresh);
on('rooms:known', refresh);
socket.on('connect', () => { if (!S.roomCode) { drawLive(); drawRecent(); } });
socket.on('connect_error', () => { if (!S.roomCode && currentView() === 'home') say(navigator.onLine ? 'Connecting to Humtaal…' : 'You’re offline. Connect to the internet to start a room.'); });
socket.on('connect', () => { if (/^(Connecting|You’re offline)/.test($('#homeError').textContent)) say(''); });

// ---------- install as an app ----------
let installEvent = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('#installBtn').hidden = false; });
$('#installBtn').onclick = async () => { if (!installEvent) return; installEvent.prompt(); await installEvent.userChoice.catch(() => {}); installEvent = null; $('#installBtn').hidden = true; };
window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; });
if (isAndroid && !inApp()) configReady.then(({ androidApp }) => { if (androidApp) { $('#androidLink').href = androidApp; $('#androidLink').hidden = false; } });

on('app:ready', () => { drawMe(); drawShelves(); refresh(); });

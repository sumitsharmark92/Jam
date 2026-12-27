// Home: start or join a room, rooms you know, open rooms, and shelves of music that starts with one tap.
// Listens: app:ready, view:change, room:entered, room:left, room:error, me:change, start:open, render, engine:change
import './home.css';
import { $, btn, dialogSetup, el, icon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, people } from '../../core/state.js';
import { configReady } from '../../core/config.js';
import { mayJoin } from '../../core/account.js';
import { socket } from '../../core/socket.js';
import { currentView, go } from '../../core/views.js';
import { hallPic } from '../../ui/hall-pic.js';
import { nowPlaying } from '../../engine/index.js';
import { colourOf, face, faceName, FACES, figureOf, lookOf } from '../../ui/faces.js';
import { recentRooms, setRecentRooms, store } from '../../utils/storage.js';
import { isAndroid, roomCodeIn } from '../../utils/links.js';
import { inApp } from '../../utils/android.js';
import { changed } from '../../utils/changed.js';
import { songCard, skeletonCards } from '../songs/index.js';
import { library } from '../library/store.js';
import { partyFor } from '../party/store.js';
import { toast } from '../../ui/toast.js';
import { setMe } from '../me/index.js';

const say = text => { $('#homeError').textContent = text; };

// ---------- start and join ----------
/** Somebody new says who they are, right here. Any name will do, also one that somebody else has. */
const nameless = () => !S.myName && !S.profile && mayJoin();
const takeName = () => { const v = $('#nameInput').value.trim(); if (v && v !== S.myName && !$('#nameFirst').hidden) setMe({ name: v }); };
// Once typed, the field stays until they go somewhere: a page that moves makes the finger miss the button.
const drawName = () => { $('#nameFirst').hidden = $('#lightPick').hidden = !nameless() && !(currentView() === 'home' && !S.room && !$('#nameFirst').hidden && $('#nameInput').value.trim() === S.myName); };
$('#nameInput').addEventListener('change', takeName);
$('#nameInput').addEventListener('keydown', e => { if (e.key === 'Enter') { takeName(); $('#startBtn').focus(); } });
const POCKET = 'jam:pocket', pocket = () => store.get(POCKET) === '1';
for (const box of document.querySelectorAll('.pocket input')) {
  box.checked = pocket();
  box.addEventListener('change', () => { store.set(POCKET, box.checked ? '1' : '0'); for (const other of document.querySelectorAll('.pocket input')) other.checked = box.checked; });
}
const startRoom = () => {
  say(''); takeName();
  if (nameless() && currentView() === 'home') { say('Type your name first, so friends know who you are.'); return $('#nameInput').focus(); }
  $('#startBtn').disabled = true;
  emit('room:create', pocket() ? { source: 'audio' } : {});
};
$('#startBtn').onclick = startRoom;
/** Both places for a code: on Home and behind the plus. */
function codeField(form, input, wrong) {
  form.addEventListener('submit', e => {
    e.preventDefault();
    const v = input.value, code = roomCodeIn(v) || v.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) { wrong('Room codes have 6 letters and numbers.'); return input.focus(); }
    wrong('');
    takeName();
    start.close();
    emit('join:open', code);
  });
  input.addEventListener('input', () => { const c = roomCodeIn(input.value); if (c) input.value = c; });
}
const start = dialogSetup($('#startDialog'));
codeField($('#codeForm'), $('#codeInput'), say);
codeField($('#startCode'), $('#startCodeInput'), text => { $('#startError').textContent = text; });
const WAYS = [
  ['room', 'Start a room', 'Friends walk in with your link', startRoom],
  ['calendar', 'Plan a party', 'Everybody gets a pass and a countdown', () => emit('party:plan')],
  ['drop', 'Bring your playlists', 'From Spotify or any list of songs', () => emit('bring:open')],
  ['radio', 'No internet', 'Jam over a phone’s hotspot', () => $('#offlineBtn').click()],
];
$('#ways').append(...WAYS.map(([ic, name, line, run]) => el('li', 'way', el('span', 'badge', icon(ic)), el('span', 'grow', el('b', null, name), el('span', null, line)), btn('hit', '', () => { start.close(); run(); }, { aria: name }))));
on('start:open', () => { $('#startError').textContent = ''; $('#startCodeInput').value = ''; start.showModal(); });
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
const ask_ = async shelf => {
  try {
    const r = await (await fetch(`/api/browse?shelf=${encodeURIComponent(shelf)}`)).json();
    return r.ok ? r.items : null;
  } catch { return null; }
};
const KEPT = 'jam:shelves'; // what the first shelves held last time, so that Home is never empty
/** A shelf's songs. If they don't come, once more a moment later, and then what was there last time. */
async function load(shelf) {
  const items = await ask_(shelf) || (await new Promise(done => setTimeout(done, 1200)), await ask_(shelf)), first = SHELVES.slice(0, 3).some(s => s[0] === shelf);
  if (!items) return store.json(KEPT, {})[shelf] || null;
  if (first && items.length) store.set(KEPT, JSON.stringify({ ...store.json(KEPT, {}), [shelf]: items.slice(0, 12) }));
  return items;
}
function shelfBox([id, title, cls = '']) {
  const strip = el('ul', `strip ${cls}`, ...skeletonCards());
  const note = el('p', 'muted'), box = el('section', 'shelf', el('div', 'shelf-head', el('h2', null, title)), strip, note);
  note.setAttribute('role', 'status');
  const fill = async () => {
    strip.classList.add('arriving');
    const items = await load(id);
    strip.classList.remove('arriving');
    if (items?.length) return strip.replaceChildren(...items.slice(0, 24).map(songCard));
    if (items) return box.remove(); // nothing on this shelf today
    // Nothing at all. The first shelf shows radio instead, which hardly ever fails; without even that it goes on trying by itself.
    if (id !== SHELVES[0][0]) return box.remove();
    const radio = await load('radio:bollywood');
    if (radio?.length) { setText(box.querySelector('h2'), 'Live on the radio'); strip.classList.add('stations'); return strip.replaceChildren(...radio.slice(0, 24).map(songCard)); }
    setText(note, navigator.onLine === false ? 'You’re offline. Music comes back with your connection.' : 'Music is taking a moment…');
    setTimeout(() => { setText(note, ''); fill(); }, 15000);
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
let shown = []; // the rooms that are drawn right now
const inside = new Map(); // code -> what we last heard about that room
/** A room as a small hall in the colours of what plays there. */
function posterCard({ code, name, line, now, live, mine = false }) {
  const li = el('li', 'poster-card');
  li.append(hallPic(now || { title: name, author: name }), live ? el('span', 'led on-now', 'LIVE') : '', el('span', 'what', el('b', null, name), el('span', 'cut', line)), btn('hit', '', () => emit('join:open', code), { aria: `Go to ${name}` }));
  if (mine) li.append(btn('icon poster-x', '', () => forget(code), { icon: 'x', aria: `Take ${name} off this list` }));
  return li;
}
/** Takes a room off this device's list. The room itself goes on. */
function forget(code) {
  setRecentRooms(recentRooms().filter(r => r.code !== code));
  inside.delete(code);
  drawRecent();
}
function drawRecent() {
  const list = shown = recentRooms().filter(r => r.code !== S.roomCode && !partyFor(r.code)).slice(0, 6);
  $('#roomsShelf').hidden = !list.length;
  $('#roomCards').replaceChildren(...list.map(r => { const p = inside.get(r.code); return posterCard({ code: r.code, name: r.name || r.code, line: p ? lineOf(p) : `Code ${r.code}`, now: p?.now, live: p?.people > 0 && !!p.now, mine: true }); }));
  // Ask who's there now, so the card says something useful.
  for (const r of list) socket.timeout(5000).emit('room:peek', { code: r.code }, (err, p) => {
    if (err || !p?.ok || shown !== list) return;
    const i = list.indexOf(r), old = $('#roomCards').children[i];
    if (!old) return;
    if (!p.exists) { inside.delete(r.code); forget(r.code); return drawBill(); } // it has ended: nothing to go back to
    inside.set(r.code, { ...p, code: r.code, mine: true });
    old.replaceWith(posterCard({ code: r.code, name: p.name, now: p.now, line: lineOf(p), live: p.people > 0 && !!p.now, mine: true }));
    drawBill();
  });
}
const lineOf = p => (p.people ? `${p.people} listening${p.now ? `, ${p.now.title}` : ''}` : p.now ? `Last played ${p.now.title}` : 'Nobody here yet');
let liveTimer, open = [];
function drawLive() {
  clearTimeout(liveTimer);
  if (currentView() !== 'home' || document.hidden) return;
  liveTimer = setTimeout(drawLive, 30000);
  if (!socket.connected) return;
  socket.timeout(6000).emit('rooms:live', {}, (err, r) => {
    const list = open = (!err && r?.rooms || []).filter(x => x.code !== S.roomCode);
    $('#liveShelf').hidden = !list.length;
    if (changed('live', list.map(x => [x.code, x.onAir, x.people, x.now?.title, x.name]))) $('#liveCards').replaceChildren(...list.map(x => posterCard({ code: x.code, name: x.name, now: x.now, live: true, line: `${x.onAir ? 'On air, ' : ''}${x.people} listening${x.now ? `, ${x.now.title}` : ''}` })));
    drawBill();
  });
}

// ---------- tonight's bill: your room, or the fullest one you could walk into, or what OneMeet is ----------
function drawBill() {
  if (currentView() !== 'home') return;
  const box = $('#tonight'), wide = matchMedia('(min-width: 900px)').matches, m = S.room && nowPlaying();
  const best = S.room ? { code: S.roomCode, name: S.room.name, now: m && !m.hidden ? m : null, people: people().length, faces: people() } : [...inside.values(), ...open].filter(p => p.people > 0 && p.now).sort((a, b) => !!b.mine - !!a.mine || b.people - a.people)[0];
  box.hidden = !best;
  $('#hero').hidden = !!best;
  if (!best) return hero();
  if (!changed('bill', [best.code, best.name, best.now?.title, best.now?.art, best.people, !!S.room, wide, best.faces?.map(f => [f.pid, f.face])])) return;
  const text = best.now ? `${best.now.title}${best.now.author ? `, ${best.now.author}` : ''}` : 'Pick the first song', n = best.people;
  const who = S.room ? (n === 1 ? 'Just you so far' : `You and ${n - 1} ${n === 2 ? 'friend' : 'friends'}`) : `${n} listening`;
  box.replaceChildren(hallPic(best.now || { title: best.name, author: best.name }, { wide, big: true }), el('span', 'led on-now', 'LIVE'),
    el('div', 'bill-text', el('h2', 'poster', best.name), el('div', 'who', best.faces ? el('span', 'pack', ...best.faces.slice(0, 5).map(u => face(u, 34))) : '', el('span', 'cut', `${who}. ${text}`)), el('span', 'btn primary big', S.room ? 'Back to the room' : 'Walk in')),
    btn('hit', '', () => (S.room ? go('room', { focus: true }) : emit('join:open', best.code)), { aria: S.room ? `Back to ${best.name}` : `Walk into ${best.name}` }));
}
on('render', drawBill);
on('engine:change', drawBill);
matchMedia('(min-width: 900px)').addEventListener('change', drawBill);
const self = () => ({ face: S.myFace, pid: S.myPid, name: S.myName });
/** As large as the place allows, whatever the name and the script. */
function fitName() {
  const sign = $('.neon', $('#heroTitle')), wide = matchMedia('(min-width: 900px)').matches, room = $('#hero').hidden ? 0 : $('#homeView').clientWidth * (wide ? 0.5 : 1) - (wide ? 40 : 34);
  if (!sign || room < 100) return;
  sign.style.setProperty('--size', '100px');
  const w = sign.scrollWidth || 1, most = wide ? Math.min(140, innerHeight * 0.17) : Math.min(innerHeight * 0.115, 104);
  sign.style.setProperty('--size', `${Math.floor(Math.max(18, Math.min(most, (room / w) * 100)))}px`);
}
addEventListener('resize', fitName);
document.fonts?.ready.then(fitName);
/** The two lights. Yours is on once there's a name, also one that's only being typed. */
function hero() {
  const typed = $('#nameInput').value.trim(), name = (!$('#nameFirst').hidden && typed) || S.profile?.name || S.myName || '', h = new Date().getHours();
  $('#hero').classList.toggle('on', !!name);
  $('#heroYou').src = figureOf(self());
  setText($('#heroName'), name || 'You');
  const known = !nameless() && $('#nameFirst').hidden, title = $('#heroTitle');
  // Their name goes up in lights, as large as it fits, also while it's only being typed.
  if (changed('hero', [name, known, h])) {
    if (!name) title.replaceChildren('Meet in the same song');
    else {
      const sign = el('span', 'neon', name);
      sign.dataset.t = name;
      title.replaceChildren(el('span', 'hi', known ? `Good ${h < 5 || h >= 17 ? 'evening' : h < 12 ? 'morning' : 'afternoon'},` : 'On stage tonight:'), ' ', sign);
    }
  }
  fitName();
  setText($('#heroText'), known ? 'Start a room and send the link to your friends.' : name ? 'Your light is on. Pick a colour, then start or join a room.' : 'Everyone hears it at the same second, each on their own phone.');
  $('#heroChange').hidden = !known;
  if (changed('others', lookOf(self()))) $('#heroOthers').replaceChildren(...[0, 1, 2, 3].map(k => { const i = el('img'); i.src = figureOf({ face: FACES[(lookOf(self()) + 1 + k * 2 - (k > 2 ? 5 : 0) + FACES.length) % FACES.length] }); i.alt = ''; i.decoding = 'async'; return i; }));
  for (const b of $('#lightPick').children) { const mine = lookOf(self()) === Number(b.dataset.i); b.setAttribute('aria-checked', String(mine)); b.tabIndex = mine ? 0 : -1; }
}
$('#nameInput').addEventListener('input', hero);
$('#heroChange').onclick = () => emit('me:open');
// ---------- what there is to do besides listening ----------
/** Everything in here needs a room. Whoever isn't in one gets one on the way. */
const inRoom = run => () => (S.roomCode ? run() : emit('room:create', { then: () => setTimeout(run, 400) }));
const THINGS = [
  ['reels', 'Watch reels', 'One swipe moves everyone', '#ff2fb0', '#7a3dff', inRoom(() => emit('reels:open'))],
  ['youtube', 'Watch videos', 'Paste a link, all press play', '#ff3b30', '#ff9a3d', () => { go('search'); document.querySelector('#searchKinds [data-kind="videos"]').click(); $('#searchInput').focus(); }],
  ['game', 'Guess the song', 'Who knows it first?', '#ffb31a', '#3dff58', inRoom(() => { emit('tab:show', 'play'); $('#gameQuery')?.scrollIntoView({ block: 'center' }); })],
  ['dance', 'Dance floor', 'Everybody down in the crowd', '#1fcbff', '#a05cff', inRoom(() => emit('floor:open'))],
  ['screen', 'Share your screen', 'Live, for the whole room', '#3d74ff', '#1fcbff', inRoom(() => emit('screen:press'))],
  ['volume', 'Loud mode', 'Many phones, one big speaker', '#ff6a1c', '#ff2a36', inRoom(() => emit('loud:open'))],
  ['calendar', 'Plan a party', 'With a countdown for all', '#3dff58', '#1cc7d6', () => emit('party:plan')],
];
$('#things').append(...THINGS.map(([ic, name, line, a, b, run]) => {
  const li = el('li', 'thing', el('i', 'photo'), el('i', 'tint'), icon(ic), el('span', 'what', el('b', null, name), el('span', null, line)), btn('hit', '', run, { aria: `${name}. ${line}` }));
  li.style.setProperty('--a', a); li.style.setProperty('--b', b);
  return li;
}));
$('#lightPick').append(...FACES.map((f, i) => { const b = btn('', '', () => setMe({ face: f }), { aria: faceName(f) }); b.setAttribute('role', 'radio'); b.dataset.i = i; b.style.setProperty('--fc', colourOf({ face: f })); return b; }));
$('#lightPick').addEventListener('keydown', e => {
  const all = [...$('#lightPick').children], to = all.indexOf(document.activeElement) + ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key] || 0), b = all[(to + all.length) % all.length];
  if (b === document.activeElement) return;
  e.preventDefault(); b.click(); b.focus();
});

$('#signUpBtn').onclick = () => emit('account:open', { step: 'up' });
$('#signInBtn').onclick = () => emit('account:open', { step: 'in' });
on('account:change', () => { drawName(); ready(); if (currentView() === 'home') refresh(); });
const drawMe = () => $('#homeMe').replaceChildren(face({ name: S.profile?.name || S.myName || '?', face: S.myFace, photo: S.profile?.photo, pid: S.myPid }, 38));
$('#homeMe').onclick = () => emit('me:open');
on('me:change', drawMe);
on('me:change', drawName);
on('me:change', hero);
function refresh() { if (currentView() !== 'home') return; hero(); drawBill(); drawRecent(); drawLive(); drawYours(); }
on('view:change', () => { if (currentView() !== 'home') drawName(); });
on('room:entered', () => { $('#nameFirst').hidden = $('#lightPick').hidden = !nameless(); });
on('view:change', refresh);
on('room:left', refresh);
on('rooms:known', refresh);
socket.on('connect', () => { if (!S.roomCode) { drawLive(); drawRecent(); } });
socket.on('connect_error', () => { if (!S.roomCode && currentView() === 'home') if (!navigator.onLine) say('You’re offline. Connect to the internet to start a room.'); });
socket.on('connect', () => { if (/^(Connecting|You’re offline)/.test($('#homeError').textContent)) say(''); });

// ---------- install as an app ----------
let installEvent = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('#installBtn').hidden = false; });
$('#installBtn').onclick = async () => { if (!installEvent) return; installEvent.prompt(); await installEvent.userChoice.catch(() => {}); installEvent = null; $('#installBtn').hidden = true; };
window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; });
if (isAndroid && !inApp()) configReady.then(({ androidApp }) => { if (androidApp) { $('#androidLink').href = androidApp; $('#androidLink').hidden = false; } });

on('app:ready', () => { drawMe(); drawShelves(); refresh(); });
drawName();
on('account:gone', () => toast('No more passwords: your name is enough now. Your songs and playlists are still on this phone.', { ms: 9000 }));
hero();

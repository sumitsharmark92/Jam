// Home: say who you are, start or join a room, rooms you know, open rooms, and shelves of music that starts with one tap.
// Listens: app:ready, view:change, room:entered, room:left, room:error, me:change, friends:seen, start:open, render
import './home.css';
import { $, btn, dialogSetup, el, icon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { configReady } from '../../core/config.js';
import { mayJoin } from '../../core/account.js';
import { socket } from '../../core/socket.js';
import { currentView, go } from '../../core/views.js';
import { cover, lightUp } from '../../ui/art.js';
import { bars } from '../../ui/bars.js';
import { colourOf, face, faceName, FACES, lookOf } from '../../ui/faces.js';
import { recentRooms, session, setRecentRooms, store } from '../../utils/storage.js';
import { hello } from '../../utils/hello.js';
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
const drawName = () => { $('#nameFirst').hidden = !nameless() && !(currentView() === 'home' && !S.room && !$('#nameFirst').hidden && S.myName && $('#nameInput').value.trim() === S.myName); };
$('#nameFirst').hidden = !nameless(); // (it's there from the first picture on, and a browser may have put the old name back in)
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
  ['room', 'Start a room', 'Then send friends the link', startRoom],
  ['calendar', 'Plan a party', 'Everybody sees the countdown', () => emit('party:plan')],
  ['drop', 'Bring your playlists', 'From Spotify or any list of songs', () => emit('bring:open')],
  ['radio', 'No internet', 'Listen over a phone’s hotspot', () => emit('offline:open')],
];
$('#ways').append(...WAYS.map(([ic, name, line, run]) => el('li', 'way', el('span', 'badge', icon(ic)), el('span', 'grow', el('b', null, name), el('span', null, line)), btn('hit', '', () => { start.close(); run(); }, { aria: name }))));
on('start:open', () => { $('#startError').textContent = ''; $('#startCodeInput').value = ''; start.showModal(); });
const ready = () => { $('#startBtn').disabled = false; };
on('room:entered', ready);
on('room:error', ({ message, code }) => { ready(); if (!code) say(message); });
// Whoever goes straight into a room doesn't see Home on the way (src/early.js). Here the way ends, in the room or not.
const arrived = () => document.documentElement.classList.remove('going');
on('room:entered', arrived);
on('room:error', arrived);
/** They typed their name on the homepage and pressed Start there (src/welcome/form.js). */
const fromHomepage = () => { const go = session.get('jam:go'); session.del('jam:go'); if (go === 'start' && !S.room) startRoom(); };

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
/** A room as the cover of what plays there, melting into its own light. */
function posterCard({ code, name, line, now, live, mine = false }) {
  const li = el('li', 'poster-card', cover(now || { title: name, author: name }, { big: true }), live ? el('span', 'on-now', 'Live') : '', el('span', 'what', el('b', null, name), el('span', 'cut', line)), btn('hit', '', () => emit('join:open', code), { aria: `Go to ${name}` }));
  li.dataset.code = code;
  lightUp(li, now || { title: name, author: name });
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

// ---------- a room somebody is in right now ----------
function drawBill() {
  if (currentView() !== 'home') return;
  const box = $('#tonight'), best = !S.room && [...inside.values(), ...open].filter(p => p.people > 0 && p.now).sort((a, b) => !!b.mine - !!a.mine || b.people - a.people)[0];
  box.hidden = !best;
  $('#hero').hidden = !!best;
  // It stands large at the top: not a second time among your rooms.
  for (const li of $('#roomCards').children) li.hidden = li.dataset.code === best?.code;
  $('#roomsShelf').hidden = ![...$('#roomCards').children].some(li => !li.hidden);
  hero();
  if (!best) return;
  if (!changed('bill', [best.code, best.name, best.now.title, best.now.art, best.people])) return;
  box.replaceChildren(cover(best.now, { big: true, lazy: false }), el('span', 'on-now', 'Live'),
    el('div', 'bill-text', el('h3', null, best.name), el('p', null, `${best.people} listening to ${best.now.title}`), el('span', 'btn primary big', 'Join')),
    btn('hit', '', () => emit('join:open', best.code), { aria: `Join ${best.name}` }));
  lightUp(box, best.now);
}

// ---------- five glasses ----------
let crowd = []; // your friends, whoever is here first
const row = bars($('#heroBars'), {
  widest: () => 110, share: () => 1, side: 0, you: p => p.name, spare: () => (nameless() ? 0 : 5), most: () => 5,
  tap: p => { if (p.pid === 'me') emit('me:open'); else $('#friendsShelf').scrollIntoView({ block: 'center', behavior: 'smooth' }); },
  invite: () => inRoom(() => emit('invite:open'))(),
});
/** Who hasn't said a name yet sees friends of light, and an empty glass of their own. It fills while they type. */
function hero() {
  const typed = $('#nameInput').value.trim(), asking = !$('#nameFirst').hidden, name = (asking && typed) || S.profile?.name || S.myName || '', known = !nameless() && !asking;
  const mine = { pid: 'me', name: name || 'You', face: S.myFace || FACES[3], status: name ? '' : 'away' }, look = lookOf(mine), others = FACES.map((f, i) => i).filter(i => i !== look);
  const list = known ? crowd.slice(0, 4).map(f => ({ ...f, status: f.now ? '' : 'offline' })) : [0, 1, 5, 3].map((k, i) => ({ pid: `light${i}`, name: '', face: FACES[others[k]], status: '' }));
  setText($('#heroTitle'), known ? hello(name) : 'Same song,\nsame second.');
  document.documentElement.classList.toggle('known', known); // (before the program is here, src/early.js says it)
  $('#heroText').hidden = known || !!name;
  $('#lightPick').hidden = known || !name;
  for (const b of $('#lightPick').children) { const on_ = look === Number(b.dataset.i); b.setAttribute('aria-checked', String(on_)); b.tabIndex = on_ ? 0 : -1; }
  $('#heroBars').inert = !known; // a picture, until it's your own
  const box = $('#heroBars'), sig = [mine, list, box.clientWidth, box.clientHeight, known];
  if (!box.clientWidth || !changed('hero', sig)) return;
  const was = box.querySelector('.seat.me')?.classList.contains('dim');
  row.draw([mine, ...list], 'me');
  if (was && name) row.hop('me');
  row.move({ bpm: 84, at: performance.now() / 1000, going: true });
}
new ResizeObserver(() => { if (currentView() === 'home') hero(); }).observe($('#heroBars'));
$('#nameInput').addEventListener('input', hero);
on('friends:seen', list => { crowd = list; if (currentView() === 'home') hero(); });
// ---------- what there is to do besides listening ----------
/** Everything in here needs a room. Whoever isn't in one gets one on the way. */
const inRoom = run => () => (S.roomCode ? run() : emit('room:create', { then: () => setTimeout(run, 400) }));
const THINGS = [
  ['screen', 'Share your screen', 'Everyone sees it live', '#2f6bff', inRoom(() => emit('screen:press'))],
  ['reels', 'Reels together', 'One swipe moves everyone', '#ff2fb0', inRoom(() => emit('reels:open'))],
  ['game', 'Guess the song', 'Who knows it first?', '#31c94a', inRoom(() => emit('game:setup'))],
  ['youtube', 'A YouTube video', 'Find one, or paste its link', '#ff3340', () => { go('search'); document.querySelector('#searchKinds [data-kind="videos"]').click(); $('#searchInput').focus(); }],
  ['dance', 'Dance floor', 'Everybody moves to the beat', '#9a4dff', inRoom(() => emit('floor:open'))],
  ['speaker', 'Loud mode', 'All phones as one speaker', '#cfd4e6', inRoom(() => emit('loud:open'))],
  ['calendar', 'Plan a party', 'With a countdown for everyone', '#ff7a1c', () => emit('party:plan')],
  ['radio', 'No internet?', 'Listen over a phone’s hotspot', '#1fcbff', () => emit('offline:open')],
];
$('#things').append(...THINGS.map(([ic, name, line, light, run]) => { const b = btn('tile', '', run); b.style.setProperty('--tile', light); b.append(icon(ic), el('b', null, name), el('span', null, line)); return el('li', null, b); }));
$('#doShelf').hidden = false;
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
on('me:change', () => { if (currentView() === 'home') hero(); });
function refresh() { if (currentView() !== 'home') return row.move({ going: false }); drawBill(); drawRecent(); drawLive(); drawYours(); }
on('view:change', () => { if (currentView() !== 'home') drawName(); });
on('room:entered', () => { $('#nameFirst').hidden = !nameless(); });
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

on('app:ready', () => { drawMe(); drawShelves(); refresh(); fromHomepage(); });
drawName();
on('render', drawBill);
on('account:gone', () => toast('No more passwords: your name is enough now. Your songs and playlists are still on this phone.', { ms: 9000 }));
hero();

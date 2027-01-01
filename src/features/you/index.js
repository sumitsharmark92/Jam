// You: what's yours, in one sheet. Your rooms, friends and parties, your songs, and the settings. The first screen opens it;
// inside a room each of these has its own place already.
// Sends: you:shown (it's open now: friends and parties fill in their part), rooms:news (your rooms, and who's in them),
//        me:open, bring:open, settings:open, data:open, room:join
// Listens: you:open, app:ready, view:change, room:entered, room:left, rooms:known, me:change
import './you.css';
import { $, btn, dialogSetup, el, icon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { configReady } from '../../core/config.js';
import { socket } from '../../core/socket.js';
import { currentView, go } from '../../core/views.js';
import { cover } from '../../ui/art.js';
import { face } from '../../ui/faces.js';
import { clientId, recentRooms, setRecentRooms } from '../../utils/storage.js';
import { isAndroid } from '../../utils/links.js';
import { inApp } from '../../utils/android.js';
import { partyFor } from '../party/store.js';

const sheet = dialogSetup($('#youDialog'));
const then = run => () => { sheet.close(); run(); };
const name = () => S.profile?.name || S.myName || '';

// ---------- you ----------
function drawMe() {
  $('#youFace').replaceChildren(face({ name: name() || '?', face: S.myFace, photo: S.profile?.photo, pid: S.myPid || clientId, me: true }, 52));
  setText($('#youName'), name() || 'No name yet');
}
$('#youMe').onclick = then(() => emit('me:open'));
on('me:change', () => { if (sheet.open) drawMe(); });
const ROWS = [
  ['search', 'Find a song', 'It starts a room with it', () => go('search')],
  ['library', 'Your songs and playlists', 'What you liked and heard, and what’s on this phone', () => go('library')],
  ['drop', 'Bring a playlist', 'From Spotify, or any list of songs', () => emit('bring:open')],
  ['gear', 'Settings', '', () => emit('settings:open')],
  ['shield', 'What’s saved about you', 'Every single thing, and a key to delete it', () => emit('data:open')],
];
$('#youRows').append(...ROWS.map(([ic, title, line, run]) => { const b = btn('', '', then(run)); b.append(icon(ic), el('span', 'grow', el('b', null, title), line && el('span', 'line', line))); return b; }));

// ---------- your rooms ----------
const inside = new Map(); // code -> what the server said about it last
let asked = 0;
const mine = () => recentRooms().filter(r => r.code !== S.roomCode && !partyFor(r.code)).slice(0, 6);
const tell = () => emit('rooms:news', mine().filter(r => inside.has(r.code)).map(r => ({ ...inside.get(r.code), code: r.code })));
/** Who's in your rooms right now? Asked when it can be seen, and every half minute after that. */
function look() {
  if (S.roomCode || document.hidden || !socket.connected || (currentView() !== 'home' && !sheet.open)) return;
  const turn = ++asked;
  for (const r of mine()) socket.timeout(5000).emit('room:peek', { code: r.code }, (err, p) => {
    if (err || !p?.ok || turn !== asked) return;
    if (p.exists) inside.set(r.code, { name: p.name, people: p.people, now: p.now }); else forget(r.code); // it has ended: nothing to go back to
    draw(); tell();
  });
}
/** Takes a room off this device's list. The room itself goes on. */
function forget(code) {
  setRecentRooms(recentRooms().filter(r => r.code !== code));
  inside.delete(code);
  draw(); tell();
}
const lineOf = p => (!p ? 'Nobody knows yet who’s there' : p.people ? `${p.people} inside${p.now ? `, ${p.now.title}` : ''}` : p.now ? `Nobody there. Last played ${p.now.title}` : 'Nobody there right now');
function draw() {
  if (!sheet.open) return;
  const list = mine();
  $('#roomsShelf').hidden = !list.length;
  $('#roomCards').replaceChildren(...list.map(r => {
    const p = inside.get(r.code), called = p?.name || r.name || r.code;
    const li = el('li', p?.people ? 'on' : '', cover(p?.now || { title: called, author: called }, { small: true }), el('span', 'grow', el('b', 'cut', called), el('span', 'line cut', p ? lineOf(p) : `Code ${r.code}`)),
      btn('hit', '', then(() => emit('room:join', r.code)), { aria: `Go back to ${called}` }), btn('icon', '', () => forget(r.code), { icon: 'x', aria: `Take ${called} off this list` }));
    li.dataset.code = r.code;
    return li;
  }));
}
setInterval(look, 30000);
socket.on('connect', look);
on('view:change', look);
on('rooms:known', () => { draw(); look(); });
on('room:left', look);
on('room:entered', () => { sheet.close(); asked++; });
on('app:ready', look);

on('you:open', () => {
  drawMe();
  sheet.showModal();
  sheet.querySelector('.dlg-body').scrollTop = 0;
  draw(); look();
  emit('you:shown');
});

// ---------- install as an app ----------
let installEvent = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('#installBtn').hidden = false; });
$('#installBtn').onclick = async () => { if (!installEvent) return; installEvent.prompt(); await installEvent.userChoice.catch(() => {}); installEvent = null; $('#installBtn').hidden = true; };
window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; });
if (isAndroid && !inApp()) configReady.then(({ androidApp }) => { if (androidApp) { $('#androidLink').href = androidApp; $('#androidLink').hidden = false; } });

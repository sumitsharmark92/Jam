// The dance floor: everybody steps out of the row, each in their own light, and moves to the song's kick. Whoever's song is on
// stands in the middle. Tap the floor to walk, tap a move to show off; chat and reactions appear over you.
// Works on a phone, and on a TV with friends' phones as the remote. Never drawn over a YouTube video.
// Sends: hall:move. Listens: floor:open, render, engine:change, tick, chat:message, react:seen, room:left
import './floor.css';
import { $, btn, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, people } from '../../core/state.js';
import { socket } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { follow } from '../../ui/kick.js';
import { covers } from '../../ui/over.js';
import { nowPlaying } from '../../engine/index.js';
import { beat } from '../../engine/beat.js';
import { inviteLink, qr } from '../invite/index.js';
import { dance, dancer, MOVES, perform, spot, still } from './dancer.js';

const view = $('#floorView'), crowd = $('#floorPeople');
const MAX = 40, kick = follow();
let open = false, places = new Map(), lock = null;
const figures = new Map(); // pid -> element
const seats = new Map(); // pid -> their number, for people who haven't walked anywhere yet
function seat(pid) {
  if (!seats.has(pid)) { const taken = new Set(seats.values()); let n = 0; while (taken.has(n)) n++; seats.set(pid, n); }
  return seats.get(pid);
}

async function show(yes = !open) {
  if (yes === open || (yes && !S.roomCode)) return;
  if (yes && nowPlaying()?.type === 'youtube') return toast('YouTube needs its picture in view, so the dance floor opens with the next song.');
  open = yes;
  view.hidden = !yes;
  covers(view, yes);
  document.body.classList.toggle('floor-on', yes);
  emit('hall:move');
  if (!yes) {
    lock?.release().catch(() => {}); lock = null;
    if (document.fullscreenElement === view) document.exitFullscreen().catch(() => {});
    figures.forEach(still); crowd.replaceChildren(); figures.clear(); seats.clear();
    return;
  }
  if (S.isCtl && matchMedia('(min-width: 900px)').matches) view.requestFullscreen?.().catch(() => {});
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* the display may sleep */ }
  const r = await new Promise(done => socket.timeout(5000).emit('floor:open', {}, (e, a) => done(e ? null : a)));
  places = new Map(Object.entries(r?.places || {}));
  $('#floorQr').replaceChildren(qr(inviteLink({ guest: true })));
  setText($('#floorCode'), S.roomCode);
  draw();
  $('#floorClose').focus({ preventScroll: true });
}
on('floor:open', () => show(true));
$('#floorClose').onclick = () => show(false);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) show(false); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && open && matchMedia('(min-width: 900px)').matches) show(false); });
on('room:left', () => show(false));

// ---------- people ----------
function draw() {
  if (!open || !S.room) return;
  const m = nowPlaying();
  if (m?.type === 'youtube') return show(false);
  const all = people(), list = [...all.filter(u => u.pid === S.myPid), ...all.filter(u => u.pid !== S.myPid)].slice(0, MAX), dj = m && !m.auto && !m.hidden ? m.byPid : '';
  setText($('#floorTitle'), m ? (m.hidden ? 'Guess the song' : m.title) : S.room.name);
  setText($('#floorBy'), [m && !m.hidden ? m.author : '', all.length > MAX ? `${all.length - MAX} more here` : ''].filter(Boolean).join('. '));
  kick.take(beat());
  for (const [pid, d] of figures) if (!list.some(u => u.pid === pid)) { still(d); d.remove(); figures.delete(pid); seats.delete(pid); }
  for (const u of [...list].sort((a, b) => a.joined - b.joined)) {
    const sig = `${u.name}|${u.face}|${u.photo}`;
    let d = figures.get(u.pid);
    if (!d || d.dataset.sig !== sig) {
      const fresh = dancer(u, u.pid === S.myPid);
      fresh.dataset.sig = sig;
      if (d) { still(d); d.replaceWith(fresh); } else { crowd.append(fresh); fresh.classList.add('new'); }
      figures.set(u.pid, d = fresh);
    }
    d.classList.toggle('me', u.pid === S.myPid);
    d.classList.toggle('away', ['away', 'offline'].includes(u.status));
    d.classList.toggle('dj', u.pid === dj);
    stand(d, places.get(u.pid) || spot(seat(u.pid), crowd.clientWidth));
    dance(d, kick);
  }
}
/** Everyone's floor moves on the same beat of the song: it's looked at again four times a second. */
on('tick', () => { if (open && kick.take(beat())) for (const d of figures.values()) dance(d, kick); });
function stand(d, { x, y }) {
  d.style.setProperty('--x', x);
  d.style.setProperty('--y', y);
  d.style.zIndex = String(10 + Math.round(y));
}
on('render', draw);
on('engine:change', draw);

/** Plays a move, then goes back to dancing. Their light stays up as long as it lasts. */
function showOff(pid, move) {
  const d = figures.get(pid);
  if (!d || !MOVES[move]) return;
  d.classList.remove(...Object.keys(MOVES));
  d.classList.add(move);
  clearTimeout(d.rest);
  d.rest = setTimeout(() => d.classList.remove(move), perform(d, move, kick));
}
socket.on('floor', ({ pid, x, y, move }) => {
  if (move) return open && showOff(pid, move);
  places.set(pid, { x, y });
  if (open && figures.has(pid)) stand(figures.get(pid), { x, y });
});
$('#floorMoves').append(...Object.entries(MOVES).map(([move, [name]]) => btn('btn', name, () => socket.emit('floor:move', { move }))));
crowd.addEventListener('click', e => {
  const r = crowd.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * 100, y = ((e.clientY - r.top) / r.height) * 100;
  socket.emit('floor:go', { x: Math.max(4, Math.min(96, x)), y: Math.max(0, Math.min(100, y)) });
});

// ---------- what they say, over their heads ----------
function over(pid, node, ms) {
  const d = open && figures.get(pid);
  if (!d) return;
  d.querySelector(`.${node.className.split(' ')[0]}`)?.remove();
  d.append(node);
  setTimeout(() => node.remove(), ms);
}
on('chat:message', ({ m, history }) => { if (!m.system && !history) over(m.pid, el('p', 'line', m.text.length > 90 ? `${m.text.slice(0, 88)}…` : m.text), 5200); });
on('react:seen', ({ emoji, pid, big }) => (big ? open && showOff(pid, 'jump') : over(pid, el('span', 'pop', emoji), 1500)));

// The dance floor: everyone in the room as a cut-out figure, dancing to the song's own tempo. Whoever's song is
// on stands at the decks. Tap the floor to walk, tap a move to show off; chat and reactions appear over your head.
// Works on a phone, and on a TV with friends' phones as the remote. Never drawn over a YouTube video.
// Listens: floor:open, render, engine:change, chat:message, room:left
import './floor.css';
import { $, btn, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, people } from '../../core/state.js';
import { socket } from '../../core/socket.js';
import { paintCover } from '../../ui/art.js';
import { toast } from '../../ui/toast.js';
import { changed } from '../../utils/changed.js';
import { isPlaying, nowPlaying, position } from '../../engine/index.js';
import { inviteLink, qr } from '../invite/index.js';
import { dancer, spot } from './dancer.js';

const view = $('#floorView'), scene = $('#floorScene'), crowd = $('#floorPeople'), plane = $('#floorPlane');
const MAX = 40;
const MOVES = [['jump', 'Jump', 1100], ['spin', 'Spin', 1300], ['wave', 'Wave', 1800], ['clap', 'Clap', 1600], ['arms', 'Arms up', 2400]];
let open = false, places = new Map(), lock = null, lamps = null;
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
  document.body.classList.toggle('floor-on', yes);
  clearInterval(lamps);
  if (!yes) {
    lock?.release().catch(() => {}); lock = null;
    if (document.fullscreenElement === view) document.exitFullscreen().catch(() => {});
    crowd.replaceChildren(); figures.clear(); seats.clear();
    return;
  }
  if (S.isCtl && matchMedia('(min-width: 900px)').matches) view.requestFullscreen?.().catch(() => {});
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* the display may sleep */ }
  const r = await new Promise(done => socket.timeout(5000).emit('floor:open', {}, (e, a) => done(e ? null : a)));
  places = new Map(Object.entries(r?.places || {}));
  $('#floorQr').replaceChildren(qr(inviteLink({ guest: true })));
  setText($('#floorCode'), S.roomCode);
  lamps = setInterval(light, 1900);
  light();
  draw();
  $('#floorClose').focus({ preventScroll: true });
}
on('floor:open', () => show(true));
$('#floorClose').onclick = () => show(false);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) show(false); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && open && matchMedia('(min-width: 900px)').matches) show(false); });
on('room:left', () => show(false));

// ---------- the floor itself: a few tiles light up and fade, one bar at a time ----------
function light() {
  if (!plane.childElementCount) plane.append(...Array.from({ length: 7 }, () => el('i')));
  if (!isPlaying() || document.hidden) return;
  [...plane.children].forEach(t => { t.style.setProperty('--tx', Math.floor(Math.random() * 18)); t.style.setProperty('--ty', Math.floor(Math.random() * 8)); });
}
/** Two beats of this song, and how far into them we are, so every screen dances together. */
function tempo() {
  const m = nowPlaying(), bpm = m?.bpm >= 60 && m.bpm <= 200 ? m.bpm : 112, beat = 60 / (bpm > 150 ? bpm / 2 : bpm);
  scene.style.setProperty('--beat', `${beat.toFixed(3)}s`);
  scene.style.setProperty('--sync', `${-(position() % (beat * 4)).toFixed(3)}s`);
}

// ---------- people ----------
function draw() {
  if (!open || !S.room) return;
  const m = nowPlaying();
  if (m?.type === 'youtube') return show(false);
  const all = people(), list = [...all.filter(u => u.pid === S.myPid), ...all.filter(u => u.pid !== S.myPid)].slice(0, MAX), dj = m && !m.auto && !m.hidden ? m.byPid : '';
  setText($('#floorTitle'), m ? (m.hidden ? 'Guess the Song' : m.title) : S.room.name);
  setText($('#floorBy'), [m && !m.hidden ? m.author : '', all.length > MAX ? `${all.length - MAX} more at the bar` : ''].filter(Boolean).join('. '));
  const art = m && !m.hidden ? m : { title: S.room.name };
  for (const [node, big] of [[$('#floorCover'), true], [$('#discA'), false], [$('#discB'), false]]) paintCover(node, art, { big, lazy: false });
  scene.classList.toggle('still', !isPlaying());
  scene.classList.toggle('crowded', list.length > 12);
  for (const [pid, d] of figures) if (!list.some(u => u.pid === pid)) { d.remove(); figures.delete(pid); seats.delete(pid); }
  for (const u of [...list].sort((a, b) => a.joined - b.joined)) {
    const sig = `${u.name}|${u.face}|${u.photo}`;
    let d = figures.get(u.pid);
    if (!d || d.dataset.sig !== sig) {
      const fresh = dancer(u);
      fresh.dataset.sig = sig;
      if (d) d.replaceWith(fresh); else crowd.append(fresh);
      figures.set(u.pid, d = fresh);
    }
    d.classList.toggle('me', u.pid === S.myPid);
    d.classList.toggle('away', ['away', 'offline'].includes(u.status));
    d.classList.toggle('dj', u.pid === dj);
    stand(d, places.get(u.pid) || spot(seat(u.pid)));
  }
  if (changed('floor-song', [m?.id, isPlaying(), S.room.at])) tempo();
}
function stand(d, { x, y }) {
  d.style.setProperty('--x', x);
  d.style.setProperty('--y', y);
  d.style.zIndex = String(10 + Math.round(y));
}
on('render', draw);
on('engine:change', draw);

/** Plays a move, then goes back to dancing. */
function perform(pid, move) {
  const d = figures.get(pid), [, , ms] = MOVES.find(m => m[0] === move) || [];
  if (!d || !ms) return;
  d.classList.remove(...MOVES.map(m => m[0]));
  void d.offsetWidth; // the same move twice starts again
  d.classList.add(move);
  clearTimeout(d.rest);
  d.rest = setTimeout(() => d.classList.remove(move), ms);
}
socket.on('floor', ({ pid, x, y, move }) => {
  if (move) return open && perform(pid, move);
  places.set(pid, { x, y });
  if (open && figures.has(pid)) stand(figures.get(pid), { x, y });
});
$('#floorMoves').append(...MOVES.map(([move, name]) => btn('btn', name, () => socket.emit('floor:move', { move }))));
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
on('chat:message', ({ m, history }) => { if (!m.system && !history) over(m.pid, el('p', 'says', m.text.length > 90 ? `${m.text.slice(0, 88)}…` : m.text), 5200); });
socket.on('react', ({ emoji, pid }) => over(pid, el('span', 'pop', emoji), 1500));

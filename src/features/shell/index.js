// The frame around everything: navigation, tabs, the phone's bottom sheet and the mini player.
// Sends: tab:change, start:open. Listens: render, engine:change, tick, room:entered, room:left, me:change
import './shell.css';
import { $, $$, btn, el, setIcon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, can, people, waiting } from '../../core/state.js';
import { mayJoin } from '../../core/account.js';
import { closeSheet, currentView, go, openSheet, phone, sheetOpen } from '../../core/views.js';
import { recentRooms } from '../../utils/storage.js';
import { paintCover } from '../../ui/art.js';
import { face } from '../../ui/faces.js';
import { toast } from '../../ui/toast.js';
import { serverNow } from '../../core/clock.js';
import { until } from '../party/when.js';
import { isPlaying, listening, local, needsTap, nowPlaying, position, pressNext, pressPlay } from '../../engine/index.js';

// ---------- tabs ----------
let tab = 'chat';
export const activeTab = () => tab;
/** Is this panel on screen right now? */
export const panelVisible = name => tab === name && !document.hidden && !!S.roomCode && (phone.matches ? sheetOpen() : true);
export function showTab(name, { open = true } = {}) {
  tab = name;
  $$('#tabs [data-tab]').forEach(t => {
    const on_ = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on_));
    t.tabIndex = on_ ? 0 : -1;
  });
  $$('.side-body > .panel').forEach(p => { p.hidden = p.id !== `panel-${name}`; });
  if (open && phone.matches) { if (currentView() !== 'room') go('room'); openSheet(); }
  emit('tab:change', name);
}
$('#tabs').addEventListener('click', e => { const t = e.target.closest('[data-tab]'); if (t) showTab(t.dataset.tab); });
$('#tabs').addEventListener('keydown', e => {
  const list = $$('#tabs [data-tab]'), i = list.indexOf(document.activeElement);
  const to = { ArrowRight: i + 1, ArrowLeft: i - 1 + list.length, Home: 0, End: list.length - 1 }[e.key];
  if (i < 0 || to === undefined) return;
  e.preventDefault();
  list[to % list.length].focus();
  showTab(list[to % list.length].dataset.tab, { open: false });
});
on('sheet:change', () => emit('tab:change', tab));

// ---------- the sheet: pull it down to close it, pull the deck up to open it ----------
const side = $('#side');
let drag = null, pulled = 0;
const hold = (up, where) => where.addEventListener('pointerdown', e => { if (phone.matches && e.isPrimary && !(up && e.target.closest('input, .reacts'))) drag = { y: e.clientY, x: e.clientX, at: e.timeStamp, moved: 0, up, target: e.target }; });
hold(false, $('#sideTop'));
hold(true, $('.now-info'));
hold(true, $('#dock'));
window.addEventListener('pointermove', e => {
  if (!drag || !e.isPrimary) return;
  drag.moved = e.clientY - drag.y;
  if (!side.classList.contains('dragging')) { if (Math.abs(drag.moved) < 8 || Math.abs(e.clientX - drag.x) > Math.abs(drag.moved) || (drag.up ? drag.moved > 0 : drag.moved < 0)) return; }
  side.classList.add('dragging');
  const h = side.offsetHeight;
  side.style.setProperty('--drag', `${drag.up ? Math.max(-h, Math.min(0, drag.moved * 1.4)) : Math.max(0, Math.min(h, drag.moved))}px`);
});
function endDrag(e) {
  if (!drag) return;
  const { moved, at, up } = drag, on_ = side.classList.contains('dragging'), fast = Math.abs(moved) / Math.max(1, e.timeStamp - at) > 0.45;
  drag = null;
  side.classList.remove('dragging');
  side.style.removeProperty('--drag');
  if (!on_ || e.type === 'pointercancel') return;
  pulled = e.timeStamp;
  if (up && (fast || moved < -90)) openSheet();
  if (!up && moved > 0 && (fast || moved > 110)) closeSheet();
}
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
$('#sideGrab').onclick = e => { if (e.timeStamp - pulled > 400) closeSheet(); }; // letting go after a pull is no tap
// iPhones don't shrink the page for the keyboard, so measure what's really visible.
const vv = window.visualViewport;
const fit = () => document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height + (vv.offsetTop || 0))}px`);
if (vv) { vv.addEventListener('resize', fit); fit(); }

// ---------- navigation ----------
function drawNav() {
  const inRoom = !!S.roomCode;
  $('#navRoom').hidden = !inRoom;
  side.hidden = !inRoom;
  $('#mini').hidden = !inRoom;
  const rooms = recentRooms().filter(r => r.code !== S.roomCode).slice(0, 6);
  $('#navRooms').hidden = !rooms.length;
  $('#navRoomList').replaceChildren(...rooms.map(r => el('li', null, btn('cut', r.name || r.code, () => emit('join:open', r.code), { aria: `Go to ${r.name || r.code}` }))));
  $('#navFace').replaceChildren(face({ name: S.profile?.name || S.myName || '?', face: S.myFace, photo: S.profile?.photo, pid: S.myPid }));
  setText($('#navName'), phone.matches ? 'You' : S.profile?.name || S.myName || (mayJoin() ? 'Set your name' : 'Sign in'));
}
on('app:ready', drawNav);
phone.addEventListener('change', drawNav);
on('room:entered', drawNav);
on('room:left', drawNav);
on('me:change', drawNav);
on('account:change', drawNav);
on('rooms:known', drawNav);
$('#navMe').onclick = () => emit('me:open');
$('#navStart').onclick = () => emit('start:open');

// ---------- mini player ----------
function drawMini() {
  if (!S.room) return;
  const m = nowPlaying();
  paintCover($('#miniCover'), m || { title: S.room.name, art: '/icons/icon-192.png' });
  setText($('#miniTitle'), m ? m.title : S.room.name);
  setText($('#miniBy'), needsTap() ? 'Tap play to listen' : local.stopped ? 'Paused for you' : !m && waiting() ? `Starts ${until(S.room.plan.at - serverNow())}` : !m ? 'Pick a song to start' : !isPlaying() ? 'Paused' : m.author || S.room.name);
  const playing = isPlaying() && !local.stopped && !needsTap();
  setIcon($('#miniPlay'), playing ? 'pause' : 'play');
  $('#miniPlay').setAttribute('aria-label', playing ? (can('play') ? 'Pause for everyone' : 'Pause just for me') : 'Play');
  $('#miniPlay').disabled = !m;
  $('#miniNext').disabled = !m;
  $('#miniNext').setAttribute('aria-label', can('play') ? 'Next song' : 'Vote to skip');
  $('#miniFaces').replaceChildren(...people().slice(0, 4).map(u => face(u, 28)));
}
on('render', drawMini);
on('engine:change', drawMini);
on('tick', () => {
  const m = nowPlaying();
  $('#miniBar').style.transform = `scaleX(${m?.duration ? Math.min(1, position() / m.duration).toFixed(4) : listening() && m?.live ? 1 : 0})`;
});
$('#miniOpen').onclick = () => go('room', { focus: true });
$('#miniPlay').onclick = pressPlay;
$('#miniNext').onclick = async () => { const r = await pressNext(); if (!r?.ok) toast(r?.error || 'Couldn’t skip.'); else if (!can('play')) toast(r.voted ? 'You voted to skip' : 'Vote taken back'); };

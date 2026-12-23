// The frame around everything: navigation, tabs, the phone's bottom sheet and the mini player.
// Listens: render, engine:change, tick, room:entered, room:left, chat:message, me:change
import './shell.css';
import { $, $$, btn, el, setIcon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, people, waiting } from '../../core/state.js';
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

// ---------- pulling the sheet up and down ----------
const side = $('#side'), top_ = $('#sideTop');
let drag = null;
top_.addEventListener('pointerdown', e => { if (phone.matches && e.isPrimary) drag = { y: e.clientY, at: e.timeStamp, moved: 0, target: e.target }; });
window.addEventListener('pointermove', e => {
  if (!drag || !e.isPrimary) return;
  drag.moved = e.clientY - drag.y;
  if (Math.abs(drag.moved) < 6 && !side.classList.contains('dragging')) return;
  side.classList.add('dragging');
  const room_ = side.offsetHeight - 92;
  const by = sheetOpen() ? Math.max(0, Math.min(room_, drag.moved)) : Math.min(0, Math.max(-room_, drag.moved));
  side.style.setProperty('--drag', `${by}px`);
});
function endDrag(e) {
  if (!drag) return;
  const { moved, at, target } = drag, fast = Math.abs(moved) / Math.max(1, e.timeStamp - at) > 0.45;
  drag = null;
  side.classList.remove('dragging');
  side.style.removeProperty('--drag');
  if (Math.abs(moved) < 6) { if (!target.closest('[data-tab]') && !sheetOpen()) openSheet(); return; }
  if (moved < 0 && (fast || moved < -90)) openSheet();
  if (moved > 0 && (fast || moved > 110)) closeSheet();
}
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
// iPhones don't shrink the page for the keyboard, so measure what's really visible.
const vv = window.visualViewport;
const fit = () => document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height + (vv.offsetTop || 0))}px`);
if (vv) { vv.addEventListener('resize', fit); fit(); }

// ---------- one line of the latest news on the closed sheet ----------
on('chat:message', ({ m }) => { $('#peek').textContent = m.system ? m.text : `${m.name}: ${m.text.replace(/\s+/g, ' ')}`; });
on('room:entered', () => { const last = S.room && $('#peek'); if (last && !last.textContent) last.textContent = 'Say hi, or pull up to see what’s next'; });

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
  setText($('#navName'), S.profile?.name || S.myName || (mayJoin() ? 'Set your name' : 'Sign in'));
}
on('app:ready', drawNav);
on('room:entered', drawNav);
on('room:left', drawNav);
on('me:change', drawNav);
on('account:change', drawNav);
on('rooms:known', drawNav);
$('#navMe').onclick = () => emit('me:open');

// ---------- mini player ----------
function drawMini() {
  if (!S.room) return;
  const m = nowPlaying();
  paintCover($('#miniCover'), m || { title: S.room.name });
  setText($('#miniTitle'), m ? m.title : S.room.name);
  setText($('#miniBy'), needsTap() ? 'Tap play to listen' : local.stopped ? 'Paused for you' : !m && waiting() ? `Starts ${until(S.room.plan.at - serverNow())}` : !m ? 'Pick a song to start' : !isPlaying() ? 'Paused' : m.author || S.room.name);
  const playing = isPlaying() && !local.stopped && !needsTap();
  setIcon($('#miniPlay'), playing ? 'pause' : 'play');
  $('#miniPlay').setAttribute('aria-label', playing ? (S.isCtl ? 'Pause for everyone' : 'Pause just for me') : 'Play');
  $('#miniPlay').disabled = !m;
  $('#miniNext').disabled = !m;
  $('#miniNext').setAttribute('aria-label', S.isCtl ? 'Next song' : 'Vote to skip');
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
$('#miniNext').onclick = async () => { const r = await pressNext(); if (!r?.ok) toast(r?.error || 'Couldn’t skip.'); else if (!S.isCtl) toast(r.voted ? 'You voted to skip' : 'Vote taken back'); };

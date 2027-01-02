// The frame around everything: the room's panel (songs, chat, people, more) and what's playing where the room isn't on the screen.
// There's no menu. The panel stays closed until somebody asks for it: then it's a sheet on a phone, and beside the song on a laptop.
// Sends: tab:change. Listens: tab:show, render, engine:change, tick, view:change, sheet:change, room:entered, room:left
import './shell.css';
import { $, $$, setIcon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, waiting } from '../../core/state.js';
import { arrange, closeSheet, currentView, go, openSheet, phone, sheetOpen } from '../../core/views.js';
import { paintCover } from '../../ui/art.js';
import { serverNow } from '../../core/clock.js';
import { until } from '../party/when.js';
import { amOut, isPlaying, listening, local, needsTap, nowPlaying, position, pressMe } from '../../engine/index.js';

// ---------- the words, and what they open ----------
const WORDS = { queue: $('#queueBtn'), chat: $('#chatBtn'), people: $('#peopleBtn'), play: $('#roomMenuBtn') };
let tab = 'chat', shown = false;
export const activeTab = () => tab;
/** Is this panel on screen right now? */
export const panelVisible = name => tab === name && !document.hidden && !!S.roomCode && sheetOpen();
export function showTab(name, { open = true } = {}) {
  tab = name;
  $$('#tabs [data-tab]').forEach(t => {
    const on_ = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on_));
    t.tabIndex = on_ ? 0 : -1;
  });
  $$('.side-body > .panel').forEach(p => { p.hidden = p.id !== `panel-${name}`; });
  if (open) { if (currentView() !== 'room') go('room'); openSheet(); }
  emit('tab:change', name);
}
on('tab:show', name => showTab(name));
for (const [name, word] of Object.entries(WORDS)) word.onclick = () => showTab(name);
$('#skip').onclick = () => $('#view').focus();
$('#addBtn').onclick = () => (S.offline ? emit('files:pick') : go('search'));
$('#sideClose').onclick = closeSheet;
$('#tabs').addEventListener('click', e => { const t = e.target.closest('[data-tab]'); if (t) showTab(t.dataset.tab); });
$('#tabs').addEventListener('keydown', e => {
  const list = $$('#tabs [data-tab]'), i = list.indexOf(document.activeElement);
  const to = { ArrowRight: i + 1, ArrowLeft: i - 1 + list.length, Home: 0, End: list.length - 1 }[e.key];
  if (i < 0 || to === undefined) return;
  e.preventDefault();
  list[to % list.length].focus();
  showTab(list[to % list.length].dataset.tab, { open: false });
});
/** The word somebody pressed gives way to the panel's own, and the keyboard goes along, there and back. */
on('sheet:change', open => {
  for (const [name, word] of Object.entries(WORDS)) word.setAttribute('aria-expanded', String(open && name === tab));
  const lost = document.activeElement === document.body || !document.activeElement?.offsetParent;
  if (open && !phone.matches && lost) $(`#tab-${tab}`).focus({ preventScroll: true });
  if (!open && shown && (lost || $('#side').contains(document.activeElement))) WORDS[tab].focus({ preventScroll: true });
  shown = open;
  emit('tab:change', tab);
});

// ---------- the sheet: pull it down to close it, pull the keys up to open it ----------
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

// ---------- what's playing, where the room isn't on the screen ----------
const mini = $('#mini'), app = $('.app');
function place() {
  side.hidden = mini.hidden = !S.roomCode;
  const home = currentView() === 'home' ? $('#frontDock') : app; // on the first screen it has the place where the name was typed
  if (mini.parentElement !== home) home.append(mini);
}
on('app:ready', place);
on('view:change', place);
for (const e of ['room:entered', 'room:left']) on(e, () => { arrange(); place(); drawMini(); });

function drawMini() {
  if (!S.room) return;
  const m = nowPlaying(), on_ = isPlaying(), out = amOut(), key = $('#miniPlay');
  paintCover($('#miniCover'), m || { title: S.room.name, art: '/icons/icon-192.png' });
  setText($('#miniTitle'), m ? m.title : S.room.name);
  setText($('#miniBy'), needsTap() ? 'The music goes on without you' : local.stopped ? 'Paused just for you' : !m && waiting() ? `Starts ${until(S.room.plan.at - serverNow())}` : !m ? 'Pick a song to start' : !on_ ? 'Paused for everyone' : m.author || S.room.name);
  setIcon(key, out ? 'play' : 'pause');
  key.classList.toggle('out', out && on_);
  key.setAttribute('aria-label', out ? 'Join back in, just me' : 'Pause for just me');
  key.hidden = !m;
  key.disabled = !out && !on_;
}
on('render', drawMini);
on('engine:change', drawMini);
on('tick', () => {
  const m = nowPlaying();
  $('#miniBar').style.transform = `scaleX(${m?.duration ? Math.min(1, position() / m.duration).toFixed(4) : listening() && m?.live ? 1 : 0})`;
});
$('#miniOpen').onclick = () => go('room', { focus: true });
$('#miniPlay').onclick = pressMe;

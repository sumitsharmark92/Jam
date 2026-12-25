// Planned parties: pick a time, send one link, count down together. The music starts by itself.
// This file: the planning form, the waiting room, the shelf on Home. The invite page is features/join.
// Listens: party:plan, render, tick, view:change, app:ready, parties:change
import './party.css';
import { $, btn, confirmDialog, dialogSetup, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, gameRunning, waiting } from '../../core/state.js';
import { ask, reply, socket } from '../../core/socket.js';
import { serverNow } from '../../core/clock.js';
import { currentView, go } from '../../core/views.js';
import { openMenu } from '../../ui/menu.js';
import { face } from '../../ui/faces.js';
import { toast } from '../../ui/toast.js';
import { changed } from '../../utils/changed.js';
import { needName } from '../me/index.js';
import { countdown, forInput, suggestions, until, when } from './when.js';
import { forgetParty, parties, partyParams, rememberParty } from './store.js';

const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };

// ---------- planning ----------
const dialog = dialogSetup($('#partyDialog'));
let moving = false; // changing the time of the party we're in
function pick(at) {
  $('#partyAt').value = forInput(at);
  document.querySelectorAll('#partyChips button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.at === $('#partyAt').value)));
}
function open({ move = false } = {}) {
  moving = move;
  setText($('#partyTitle'), move ? 'Another time' : 'Plan a party');
  $('#partyWhy').hidden = move;
  $('#partyNameField').hidden = move;
  $('#partyGo').textContent = move ? 'Move the party' : 'Make the invite';
  $('#partyGo').disabled = false;
  $('#partyError').textContent = '';
  const list = suggestions();
  $('#partyChips').replaceChildren(...list.map(([label, at]) => { const b = btn('chip', label, () => pick(at)); b.dataset.at = forInput(at); return b; }));
  $('#partyAt').min = forInput(Date.now() + 60000);
  $('#partyAt').max = forInput(Date.now() + 59 * 86400000);
  setText($('#partyZone'), 'Your time. Friends elsewhere see it in theirs.');
  pick(move ? S.room.plan.at : list[Math.min(1, list.length - 1)][1]);
  dialog.showModal();
}
on('party:plan', open);
$('#planBtn').onclick = () => open();
$('#partyAt').addEventListener('input', () => pick(new Date($('#partyAt').value).getTime() || Date.now()));
$('#partyForm').addEventListener('submit', async e => {
  e.preventDefault();
  const at = new Date($('#partyAt').value).getTime(), wrong = text => { $('#partyError').textContent = text; $('#partyAt').focus(); };
  if (!at) return wrong('Pick a day and a time.');
  if (at < Date.now() + 5000) return wrong('That time has passed. Pick a later one.');
  if (moving) { const r = await ask('room:plan', { at, tz: zone() }); if (!r.ok) return wrong(r.error); dialog.close(); return toast('Everyone sees the new time'); }
  const roomName = $('#partyName').value.trim();
  dialog.close();
  needName('Friends see this name on the invite.', () => emit('room:create', { roomName: roomName || `${S.profile?.name || S.myName}’s party`, plan: { at, tz: zone() }, then: () => emit('invite:open') }));
});

// ---------- the calendar ----------
/** Adds a party to the person's own calendar, which can then remind them. */
export function calendarMenu(anchor, { code, name, at, link }) {
  const stamp = ms => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, ''), url = `${location.origin}/r/${code}?${link}`;
  openMenu(anchor, [
    { label: 'Google Calendar', icon: 'calendar', run: () => window.open(`https://calendar.google.com/calendar/render?${new URLSearchParams({ action: 'TEMPLATE', text: name, dates: `${stamp(at)}/${stamp(at + 3 * 3600000)}`, details: `Listen together on Humtaal: ${url}` })}`, '_blank', 'noopener') },
    { label: 'Apple, Outlook and others', icon: 'calendar', run: () => { location.href = `/calendar?code=${code}&${link}`; } },
  ], { label: 'Add to a calendar' });
}

// ---------- waiting in the room ----------
function drawClock(box, at) {
  const c = countdown(at - serverNow()), had = box.big.textContent;
  setText(box.big, c.big); setText(box.small, c.small); setText(box.rest, c.rest);
  box.root.style.setProperty('--len', c.big.length);
  box.root.classList.toggle('last', !!c.last);
  if (c.last && had !== c.big && !document.body.classList.contains('calm') && !matchMedia('(prefers-reduced-motion: reduce)').matches) box.big.animate([{ transform: 'scale(1.25)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
}
const clock = { root: $('#partyClock'), big: $('#clockBig'), small: $('#clockSmall'), rest: $('#clockRest') };
/** Round pictures and names of who's coming. */
export function comingLine({ coming = [], count = 0 }) {
  const names = coming.map(c => (c.pid === S.myPid ? 'you' : c.name)).sort((a, b) => (b === 'you') - (a === 'you')), more = count - Math.min(2, names.length);
  const text = !count ? 'Nobody has said yes yet.' : names.length === 1 ? `${names[0] === 'you' ? 'You’re' : `${names[0]} is`} coming.`
    : `${[...names.slice(0, 2).map((n, i) => (i === 0 && n === 'you' ? 'You' : n)), more > 0 ? `${more} more` : ''].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1')} are coming.`;
  return [el('span', 'pack', ...coming.slice(0, 4).map(c => face(c, 34))), el('span', null, text)];
}
function draw() {
  const w = waiting() && !gameRunning();
  document.body.classList.toggle('waiting', w);
  $('#party').hidden = !w;
  clock.root.hidden = !w || document.body.classList.contains('screening');
  if (S.room?.plan) {
    const { at, link, coming } = S.room.plan;
    if (changed('party-kept', [at, link, S.room.name])) rememberParty({ code: S.roomCode, at, link, name: S.room.name, host: S.room.hostName, mine: S.role === 'owner', coming: coming.some(c => c.pid === S.myPid) || S.role === 'owner' });
  }
  if (!w) return;
  const { plan } = S.room;
  drawClock(clock, plan.at);
  setText($('#partyWhen'), when(plan.at));
  if (changed('coming', [plan.coming, plan.count, S.myPid])) $('#partyComing').replaceChildren(...comingLine(plan));
  const n = S.room.queue.length;
  setText($('#partyNote'), n ? `${n} ${n === 1 ? 'song is' : 'songs are'} waiting. The first starts at ${when(plan.at).split(', ').pop()}, even with your phone locked.` : 'Add songs for the night. If nobody does, Humtaal picks the first one.');
}
on('render', draw);
on('screen:placed', draw);
on('tick', () => { if (waiting()) drawClock(clock, S.room.plan.at); });
on('room:left', () => { document.body.classList.remove('waiting'); $('#party').hidden = true; clock.root.hidden = true; });
$('#partyAdd').onclick = () => go('search');
const toCalendar = anchor => calendarMenu(anchor, { code: S.roomCode, name: S.room.name, at: S.room.plan.at, link: S.room.plan.link });
$('#partyCal').onclick = e => toCalendar(e.currentTarget);
$('#partyStart').onclick = async () => {
  const early = S.room.plan.at - serverNow() > 60000;
  if (!early || await confirmDialog({ title: 'Start the party now?', text: `It’s planned for ${when(S.room.plan.at)}. Friends who come then will find it running.`, yes: 'Start now' })) reply(await ask('room:plan', { start: true }));
};
$('#partyMore').onclick = e => openMenu(e.currentTarget, [
  { label: 'Add to your calendar', icon: 'calendar', run: () => toCalendar($('#partyMore')) },
  { label: 'Pick another time', icon: 'clock', run: () => open({ move: true }) },
  { label: 'Call it off', icon: 'x', danger: true, run: async () => { if (await confirmDialog({ title: 'Call the party off?', text: 'The room stays, and music starts whenever you like.', yes: 'Call it off', danger: true })) { reply(await ask('room:plan', { off: true })); forgetParty(S.roomCode); } } },
], { label: 'Party options' });

// ---------- Home ----------
/** The day on an LED sign: weekday, date, month. */
export function dateSign(at) {
  const d = new Date(at), part = o => d.toLocaleDateString([], o).toUpperCase();
  return [el('span', 'led', part({ weekday: 'short' })), el('b', 'led', String(d.getDate())), el('span', 'led', part({ month: 'short' }))];
}
function shelf() {
  if (currentView() !== 'home') return;
  const list = parties().filter(p => p.coming && p.code !== S.roomCode);
  $('#partyShelf').hidden = !list.length;
  if (!list.length) return;
  const line = (p, count) => { const left = p.at - Date.now(); return [left > 0 ? `${when(p.at)}, ${until(left)}` : 'On now', count > 1 ? `${count} coming` : ''].filter(Boolean).join('. '); };
  $('#partyCards').replaceChildren(...list.map(p => {
    const text = el('span', 'cut', line(p)), li = el('li', 'room-card', el('span', 'date-sign', ...dateSign(p.at)), el('span', 'grow', el('b', 'cut', p.name), text), btn('hit', '', () => emit(p.mine ? 'room:join' : 'join:open', p.code), { aria: `Open ${p.name}` }));
    socket.timeout(5000).emit('room:peek', { code: p.code, party: partyParams(p.code) }, (err, r) => {
      if (err || !r?.ok) return;
      if (!r.exists || !r.plan) { text.textContent = 'This party was called off'; forgetParty(p.code); return; }
      if (r.plan.at !== p.at) { rememberParty({ code: p.code, at: r.plan.at }); p.at = r.plan.at; li.firstChild.replaceWith(el('span', 'date-sign', ...dateSign(p.at))); }
      setText(text, line(p, r.plan.count));
    });
    return li;
  }));
}
on('app:ready', shelf);
on('parties:change', shelf);
on('view:change', shelf);
on('room:left', shelf);
socket.on('connect', () => { if (!S.roomCode) shelf(); });

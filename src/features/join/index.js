// The invite page: what's playing in the room, who's hosting, your name, and one button.
// Joining happens inside the tap, so the music can start straight away and keep going when the phone locks.
// Listens: join:open (code), app:ready, room:error, room:entered
import './join.css';
import { $, btn, dialogSetup, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { canSleep, socket } from '../../core/socket.js';
import { paintCover, tint } from '../../ui/art.js';
import { session as tabSession } from '../../utils/storage.js';
import { setMe } from '../me/index.js';

const dialog = dialogSetup($('#joinDialog'));
let code = '';
const PROBLEMS = {
  not_found: ['This room has ended', 'The code may be wrong, or the host closed the room.'],
  locked: ['This room is locked', 'Only people who’ve been in it can come back. Ask the host to unlock it.'],
  full: ['This room is full', 'Try again in a little while.'],
  banned: ['You can’t join this room', 'The host removed you from it.'],
  slow_down: ['Too many tries', 'Wait a minute, then try again.'],
  offline: ['Can’t reach JamRoom', 'Check your internet connection and try again.'],
};
function problem(reason, message) {
  const [title, text] = PROBLEMS[reason] || ['Couldn’t join', message || 'Something went wrong.'];
  dialog.classList.add('closed');
  setText($('#joinName'), title);
  setText($('#joinHost'), '');
  setText($('#joinLine'), text);
  $('#joinForm').hidden = true;
  const again = ['offline', 'full', 'slow_down', 'locked'].includes(reason) || !PROBLEMS[reason];
  $('#joinHelp').replaceChildren(...(again ? [btn('btn', 'Try again', () => openInvite(code))] : []), btn('btn primary', 'Start your own room', () => { dialog.close(); emit('room:create', {}); }));
}
async function openInvite(c) {
  code = c;
  if (S.roomCode === c) return;
  dialog.classList.remove('closed');
  $('#joinForm').hidden = false;
  $('#joinHelp').replaceChildren();
  $('#joinError').textContent = '';
  $('#joinGo').disabled = false;
  $('#joinNameField').hidden = !!S.profile;
  $('#joinNameInput').value = S.myName;
  setText($('#joinHost'), `Room ${c}`);
  setText($('#joinName'), 'You’re invited');
  setText($('#joinLine'), ' ');
  paintCover($('#joinCover'), { title: c }, { lazy: false });
  if (!dialog.open) dialog.showModal();
  if (!S.myName && !S.profile) $('#joinNameInput').focus({ preventScroll: true }); else $('#joinGo').focus({ preventScroll: true });
  const peek = () => socket.timeout(7000).emit('room:peek', { code: c }, (err, r) => {
    if (code !== c || !dialog.open) return;
    if (err || !r?.ok) return; // the button still works; this was only a preview
    if (!r.exists) return problem('not_found');
    paintCover($('#joinCover'), r.now ? { ...r.now, artBig: '' } : { title: r.name }, { lazy: false });
    tint(r.now || { title: r.name }, r.theme);
    setText($('#joinName'), r.name);
    setText($('#joinHost'), r.host ? `${r.host} invited you to` : 'You’re invited to');
    setText($('#joinLine'), [r.description, r.now ? `${r.now.playing ? 'Playing' : 'Paused on'} ${r.now.title}${r.now.author ? ` by ${r.now.author}` : ''}.` : 'No music yet.', r.people ? `${r.people} ${r.people === 1 ? 'person is' : 'people are'} listening.` : 'Nobody’s here right now.'].filter(Boolean).join(' '));
    if (r.full) problem('full');
  });
  if (socket.connected) return peek();
  socket.once('connect', peek);
  if (canSleep) setTimeout(() => { if (!socket.connected && code === c) setText($('#joinLine'), 'The live server is waking up. That can take a minute.'); }, 2500);
}
on('join:open', openInvite);
dialog.addEventListener('close', () => { if (!S.roomCode) { tint(null); if (location.search.includes('room=')) history.replaceState(history.state, '', '/'); } });

$('#joinForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('#joinNameInput').value.trim();
  if (!S.profile && !name) { $('#joinError').textContent = 'Type your name so friends know it’s you.'; return $('#joinNameInput').focus(); }
  if (!S.profile) setMe({ name });
  $('#joinGo').disabled = true;
  emit('room:join', code);
});
on('room:error', ({ message, reason, code: c }) => {
  if (!c) return;
  if (reason === 'cancelled') { $('#joinGo').disabled = false; return; }
  code = c;
  if (!dialog.open) dialog.showModal();
  $('#joinGo').disabled = false;
  problem(reason, message);
});
on('room:entered', () => dialog.open && dialog.close());

on('app:ready', () => {
  const c = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (c.length !== 6) return;
  // A refresh inside a room goes straight back in; the browser may ask for one tap before sound.
  if (tabSession.get('jam:in') === c && (S.myName || S.profile)) {
    const goBack = () => emit('room:join', c);
    if (socket.connected) goBack(); else socket.once('connect', goBack);
  } else openInvite(c);
});

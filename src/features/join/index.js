// The invite page: the song that's playing, the lights of the friends in there, your name, and one button.
// Joining happens inside the tap, so the music can start straight away and keep going when the phone locks.
// Listens: join:open (code), app:ready, room:error, room:entered
import './join.css';
import { $, btn, dialogSetup, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { ask, canSleep, introduce, socket } from '../../core/socket.js';
import { tint } from '../../ui/art.js';
import { bars } from '../../ui/bars.js';
import { FACES, colourOf, lookOf } from '../../ui/faces.js';
import { copyOf, hanger, lampLight } from '../../ui/glow.js';
import { effect } from '../scene/index.js';
import { clientId, session as tabSession } from '../../utils/storage.js';
import { setMe } from '../me/index.js';
import { accountsOn, mayJoin } from '../../core/account.js';
import { serverNow, syncClock } from '../../core/clock.js';
import { calendarMenu, comingLine, dateSign } from '../party/index.js';
import { linkFor, partyFor, partyParams, rememberParty } from '../party/store.js';
import { starts } from '../party/when.js';
import { setRemote } from '../../engine/index.js';
import { go } from '../../core/views.js';
import { comingFirst, inviteButton, inviteWords } from '../../../shared/invite.js';

const dialog = dialogSetup($('#joinDialog'));
// ---------- a look inside ----------
const place = hanger($('#joinCover')), row = bars($('#joinBars'), { widest: () => 88, share: () => (bare ? 0.86 : 0.56), side: 6, spare: () => 5, most: () => 5 });
let inside = []; // the colours of up to four people in there
let bare = false; // nothing plays in there: the bars have the whole place, and the light is theirs
let first = $('#joinCover').firstElementChild; // the cover that came with the page (server/invite.js), until this program hangs up its own
/** Your glass is empty until there's a name. Then it lights up, and a tap on it changes your colour. */
function drawMe() {
  const name = $('#joinNameField').hidden ? S.profile?.name || S.myName || '' : $('#joinNameInput').value.trim(), was = $('.seat.me', dialog)?.classList.contains('dim');
  row.draw([{ pid: 'me', name: name || 'You', face: S.myFace || FACES[lookOf({ pid: S.myPid || clientId })], status: name ? '' : 'away' }, ...inside.map((face, i) => ({ pid: `light${i}`, name: '', face, status: '' }))], 'me');
  setText($('.seat.me b', dialog) || {}, name || 'You');
  if (was && name) row.hop('me');
}
$('#joinBars').addEventListener('click', e => { if (!e.target.closest('.seat.me')) return; setMe({ face: FACES[(lookOf({ face: S.myFace, pid: S.myPid || clientId }) + 1) % FACES.length] }); drawMe(); });
$('#joinNameInput').addEventListener('input', drawMe);
new ResizeObserver(() => { if (dialog.open) drawMe(); }).observe($('#joinBars'));
/** Somebody whose name we know isn't asked for it again. One tap still changes it. */
function askName(yes) {
  const fixed = !!S.profile || accountsOn();
  $('#joinNameField').hidden = fixed || !yes;
  $('#joinAs').hidden = fixed || yes;
  setText($('#joinAsName'), S.myName);
}
$('#joinRename').onclick = () => { askName(true); $('#joinNameInput').value = S.myName; $('#joinNameInput').focus(); $('#joinNameInput').select(); drawMe(); };
/** The song's cover, and its light behind everything. Without a song it's the light of the people in there. */
async function hang(what) {
  const shown = await place.show(what), g = what ? shown : lampLight(inside.map(face => colourOf({ face })));
  if (!g) return;
  first?.remove(); first = null;
  const wash = el('div', 'wash', copyOf(g.wash));
  wash.style.setProperty('--deep', Math.max(0.6, g.deep).toFixed(2));
  wash.style.setProperty('--floor', `${Math.round($('#joinHall').getBoundingClientRect().bottom)}px`);
  const light = $('#joinLight'), before = [...light.children];
  light.append(wash);
  void wash.offsetWidth; // (it starts dark)
  wash.classList.add('on');
  setTimeout(() => before.forEach(w => w.remove()), 900);
}
let code = '', party = null, seen = Promise.resolve(); // party: { at, coming, count } while it hasn't started. seen: we know what the room is like
/** Scanned from a TV at a party: this phone only adds songs and votes, and stays silent. */
let guest = new URLSearchParams(location.search).get('guest') === '1';
const PROBLEMS = {
  accounts_down: ['Sign-in isn’t answering', 'Try again in a minute.'],
  not_found: ['This room has ended', 'The code may be wrong, or the host closed the room.'],
  locked: ['This room is locked', 'Only people who’ve been in it can come back. Ask the host to unlock it.'],
  full: ['This room is full', 'Try again in a little while.'],
  banned: ['You can’t join this room', 'The host removed you from it.'],
  slow_down: ['Too many tries', 'Wait a minute, then try again.'],
  offline: ['Can’t reach OneMeet', 'Check your internet connection and try again.'],
};
function problem(reason, message) {
  const [title, text] = PROBLEMS[reason] || ['Couldn’t join', message || 'Something went wrong.'];
  dialog.classList.add('closed');
  drawParty(null);
  setText($('#joinName'), title);
  setText($('#joinHost'), '');
  setText($('#joinLine'), text);
  $('#joinForm').hidden = true;
  const again = ['offline', 'accounts_down', 'full', 'slow_down', 'locked'].includes(reason) || !PROBLEMS[reason];
  $('#joinHelp').replaceChildren(...(again ? [btn('btn', 'Try again', () => openInvite(code))] : []), btn('btn primary', 'Start your own room', () => { dialog.close(); emit('room:create', {}); }));
}
async function openInvite(c) {
  code = c;
  if (S.roomCode === c) return;
  const written = dialog.dataset.room === c; // the invite link's page came with this room in it: then there's nothing to clear away
  bare = written && 'quiet' in dialog.dataset;
  delete dialog.dataset.room;
  dialog.classList.remove('closed');
  $('#joinForm').hidden = false;
  $('#joinHelp').replaceChildren();
  $('#joinError').textContent = '';
  $('#joinGo').disabled = false;
  askName(!S.myName);
  if (S.myName) $('#joinNameInput').value = S.myName; // (without one, keep what they typed while the program was on its way)
  inside = [];
  if (!written) {
    drawParty(null);
    setText($('#joinHost'), `Room ${c}`);
    setText($('#joinName'), 'You’re invited');
    setText($('#joinLine'), ' ');
    first?.remove(); first = null;
  }
  if (!first) hang(null);
  drawMe();
  if (!dialog.open) dialog.showModal();
  row.move({ bpm: 84, at: performance.now() / 1000, going: true });
  if (!S.myName && !S.profile && !accountsOn()) $('#joinNameInput').focus({ preventScroll: true }); else $('#joinGo').focus({ preventScroll: true });
  let told;
  seen = new Promise(r => { told = r; });
  const peek = () => socket.timeout(7000).emit('room:peek', { code: c, party: partyParams(c) }, (err, r) => {
    setTimeout(told); // (after what follows here)
    if (code !== c || !dialog.open) return;
    if (err || !r?.ok) return; // the button still works; this was only a preview
    if (!r.exists) return problem('not_found');
    inside = r.lights?.length ? r.lights : FACES.slice(0, Math.min(4, r.people)); // an older server only knows how many
    bare = !r.now && !r.plan;
    hang(r.now ? { ...r.now, artBig: '' } : null);
    drawMe();
    tint(r.now || { title: r.name }, r.theme);
    setText($('#joinName'), r.name);
    partyHost = r.host;
    const { host, line } = inviteWords(r, guest);
    setText($('#joinHost'), host);
    setText($('#joinLine'), line);
    if (r.plan && !r.plan.started) { drawParty(r.plan, r); syncClock(3); } else if (r.full) problem('full');
  });
  if (socket.connected) return peek();
  socket.once('connect', peek);
  if (canSleep) setTimeout(() => { if (!socket.connected && code === c) setText($('#joinLine'), 'The live server is waking up. That can take a minute.'); }, 2500);
}
// ---------- a party that hasn't started ----------
/** Yes or no first; going in early is the second choice. Ten minutes before the start it's an ordinary invite again. */
function drawParty(plan, r = null) {
  const early = comingFirst(plan, serverNow()), yes = early && !!partyFor(code)?.coming;
  party = early ? plan : null;
  $('#joinHall').classList.toggle('dated', !!plan);
  $('#joinDate').hidden = !plan;
  $('#joinComing').hidden = !plan;
  $('#joinGo').textContent = inviteButton(!!party, guest);
  $('#joinIn').hidden = !party;
  $('#joinYes').hidden = !yes;
  if (!plan) return;
  $('#joinForm').hidden = yes;
  $('#joinDate').replaceChildren(...dateSign(plan.at));
  $('#joinComing').replaceChildren(...comingLine(plan));
  setText($('#joinHost'), yes ? 'You’re on the list for' : r?.host ? `${r.host} invited you to` : $('#joinHost').textContent);
  setText($('#joinLine'), starts(plan.at, serverNow()));
}
const me = () => ({ name: S.profile?.name || S.myName || 'Guest', face: S.myFace, clientId, session: S.session });
async function answer(coming) {
  await introduce();
  const c = code, r = await ask('room:rsvp', { code: c, ...me(), coming, party: partyParams(c) });
  $('#joinGo').disabled = false;
  if (!r.ok) { $('#joinError').textContent = r.error; return; }
  S.myPid ||= r.pid;
  rememberParty({ code: c, at: r.plan.at, name: $('#joinName').textContent, link: linkFor(c), coming, mine: false });
  if (code === c && dialog.open) { drawParty(r.plan, { host: partyHost }); (coming ? $('#joinCal') : $('#joinGo')).focus({ preventScroll: true }); }
}
let partyHost = '';
$('#joinCal').onclick = e => calendarMenu(e.currentTarget, { code, name: $('#joinName').textContent, at: party.at, link: linkFor(code) });
$('#joinNo').onclick = () => answer(false);
const goIn = () => { if (!nameOk()) return; emit('room:join', code); };
$('#joinIn').onclick = goIn;
$('#joinWait').onclick = goIn;

on('join:open', openInvite);
on('account:change', () => { askName(!S.myName); drawMe(); });
dialog.addEventListener('close', () => { dialog.classList.remove('still'); row.move({ going: false }); if (!S.roomCode) { tint(null); if (location.search.includes('room=') && !S.roomCode) history.replaceState(history.state, '', '/'); } });

function nameOk() {
  if (accountsOn()) return true; // the account has a name
  if ($('#joinNameField').hidden) return true;
  const name = $('#joinNameInput').value.trim();
  if (!S.profile && !name) { $('#joinError').textContent = 'Type your name so friends know it’s you.'; $('#joinNameInput').focus(); return false; }
  if (!S.profile) setMe({ name });
  return true;
}
$('#joinForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!nameOk()) return;
  $('#joinGo').disabled = true;
  if ($('#joinGo').textContent === inviteButton(true)) await seen; // the page said so before this program knew of any party
  if (!party) return emit('room:join', code);
  if (mayJoin()) return answer(true);
  emit('account:open', { why: 'to say you’re coming', then: () => answer(true), cancelled: () => { $('#joinGo').disabled = false; } });
});
on('room:error', ({ message, reason, code: c }) => {
  if (!c) return;
  if (reason === 'cancelled') { $('#joinGo').disabled = false; return; }
  code = c;
  if (!dialog.open) dialog.showModal();
  $('#joinGo').disabled = false;
  problem(reason, message);
});
on('room:entered', () => {
  if (dialog.open) { dialog.close(); setTimeout(() => effect('doors'), 200); } // the same cover hangs in the room: it only gets brighter
  if (!guest) return;
  guest = false; // only for the room it was scanned for
  setRemote(true, { keep: false });
  go('search');
});

on('app:ready', () => {
  const c = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (c.length !== 6) return;
  // A refresh inside a room goes straight back in; the browser may ask for one tap before sound.
  if (tabSession.get('jam:in') === c && (S.myName || S.profile) && mayJoin()) {
    const goBack = () => emit('room:join', c);
    if (socket.connected) goBack(); else socket.once('connect', goBack);
  } else { dialog.classList.add('still'); openInvite(c); } // it has stood there since the first picture (src/early.js)
});

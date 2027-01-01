// The invite page: who's in there, each in their own light, the song that plays, your name, and one button.
// Joining happens inside the tap, so the music can start straight away and keep going when the phone locks.
// Listens: join:open (code), app:ready, room:error, room:entered
import './join.css';
import { $, btn, dialogSetup, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { lightPicked, S } from '../../core/state.js';
import { ask, canSleep, introduce, socket } from '../../core/socket.js';
import { tint } from '../../ui/art.js';
import { capsules } from '../../ui/capsules.js';
import { FACES, lookOf } from '../../ui/faces.js';
import { fitTitle } from '../../ui/fit.js';
import { copyOf, hanger } from '../../ui/glow.js';
import { beat } from '../../engine/beat.js';
import { clientId, session as tabSession, store } from '../../utils/storage.js';
import { setMe } from '../me/index.js';
import { freeLight } from '../../../shared/looks.js';
import { accountsOn, mayJoin } from '../../core/account.js';
import { serverNow, syncClock } from '../../core/clock.js';
import { calendarMenu, comingLine, dateSign } from '../party/index.js';
import { linkFor, partyFor, partyParams, rememberParty } from '../party/store.js';
import { starts } from '../party/when.js';
import { setRemote } from '../../engine/index.js';
import { go } from '../../core/views.js';
import { comingFirst, inviteButton, inviteWords, quietLine, TRUST } from '../../../shared/invite.js';
import { fromIcon, safariLine } from '../../front/icon.js';
import { toast } from '../../ui/toast.js';

const dialog = dialogSetup($('#joinDialog'));
// ---------- a look inside ----------
const wide = matchMedia('(min-width: 900px), (min-width: 600px) and (min-aspect-ratio: 3/2)'); // (the same as in front.css)
const row = capsules($('#joinBars'), { widest: () => (wide.matches ? Math.min(innerWidth * 0.083, innerHeight * 0.152) : 140), whole: () => wide.matches, spare: () => 5, most: () => 5 }), sleeve = hanger($('#joinCover'));
let inside = []; // the lights of up to four people in there
const wasTold = () => store.get('jam:told') === '1';
function say(text = '', wrong = false) {
  const p = $('#joinError');
  p.classList.toggle('wrong', wrong);
  if (text || !fromIcon) setText(p, text || quietLine(wasTold())); else p.replaceChildren(safariLine(say));
}
/** You're an outline until there's a name. Then your light goes on, and a tap on it makes you somebody else. */
function drawMe() {
  const name = $('#joinNameField').hidden ? S.profile?.name || S.myName || '' : $('#joinNameInput').value.trim(), was = $('.seat.me', dialog)?.classList.contains('dim');
  row.draw([{ pid: 'me', name: name || 'You', face: S.myFace || FACES[lookOf({ pid: S.myPid || clientId })], status: name ? '' : 'away' }, ...inside.map((face, i) => ({ pid: `light${i}`, name: '', face, status: '' }))], 'me');
  if (was && name) row.hop('me');
}
$('#joinBars').addEventListener('click', e => { if (!e.target.closest('.seat.me')) return; setMe({ face: FACES[(lookOf({ face: S.myFace, pid: S.myPid || clientId }) + 1) % FACES.length] }); drawMe(); });
$('#joinNameInput').addEventListener('input', () => { say(); drawMe(); });
new ResizeObserver(() => { if (dialog.open) { drawMe(); fitTitle($('#joinName')); } }).observe($('#joinBars'));
function called(name) { setText($('#joinName'), name); fitTitle($('#joinName')); }
/** Somebody whose name we know finds it written there already. With an account, the account says who they are. */
function askName() {
  $('#joinNameField').hidden = !!S.profile || accountsOn();
  if (S.myName) $('#joinNameInput').value = S.myName; // (without one, keep what they typed while the program was on its way)
}
/** The song's sleeve, and its light behind everything. Without a song it's the first screen's own. */
async function hang(what) {
  const g = await sleeve.show(what), light = $('#joinLight');
  if (what && !g) return; // another one came first
  const wash = el('div', `wash${g ? '' : ' own'}`, g ? copyOf(g.wash) : null), before = [...light.children];
  if (g) wash.style.setProperty('--lit', g.lit.toFixed(2));
  light.append(wash);
  void wash.offsetWidth; // (it starts dark)
  wash.classList.add('on');
  setTimeout(() => before.forEach(w => w.remove()), 250);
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
  called(title);
  setText($('#joinHost'), '');
  setText($('#joinLine'), text);
  sleeve.show(null);
  $('#joinForm').hidden = true;
  const again = ['offline', 'accounts_down', 'full', 'slow_down', 'locked'].includes(reason) || !PROBLEMS[reason];
  $('#joinHelp').replaceChildren(...(again ? [btn('btn outline', 'Try again', () => openInvite(code))] : []), btn('btn primary', 'Start your own room', () => { dialog.close(); emit('room:create', { opening: true }); }));
}
async function openInvite(c) {
  code = c;
  if (S.roomCode === c) return;
  const written = dialog.dataset.room === c; // the invite link's page came with this room in it: then there's nothing to clear away
  delete dialog.dataset.room;
  dialog.classList.remove('closed');
  $('#joinForm').hidden = false;
  $('#joinHelp').replaceChildren();
  $('#joinGo').disabled = false;
  say();
  askName();
  inside = [];
  if (!written) {
    drawParty(null);
    setText($('#joinHost'), `Room ${c}`);
    setText($('#joinName'), 'You’re invited');
    setText($('#joinLine'), ' ');
  }
  if (!written) hang(null);
  if (!dialog.open) dialog.showModal();
  drawMe();
  fitTitle($('#joinName'));
  row.move({ ...beat(), at: performance.now() / 1000, going: true });
  if (!S.myName && !S.profile && !accountsOn()) $('#joinNameInput').focus({ preventScroll: true }); else $('#joinGo').focus({ preventScroll: true });
  let told;
  seen = new Promise(r => { told = r; });
  const peek = () => socket.timeout(7000).emit('room:peek', { code: c, party: partyParams(c) }, (err, r) => {
    setTimeout(told); // (after what follows here)
    if (code !== c || !dialog.open) return;
    if (err || !r?.ok) return; // the button still works; this was only a preview
    if (!r.exists) return problem('not_found');
    inside = r.lights?.length ? r.lights : FACES.slice(0, Math.min(4, r.people)); // an older server only knows how many
    if (!lightPicked() && S.myFace) S.myFace = freeLight(S.myFace, inside);
    hang(r.now && !(r.plan && !r.plan.started) ? { ...r.now, artBig: '' } : null);
    drawMe();
    tint(r.now || { title: r.name }, r.theme);
    called(r.name);
    if (r.now?.bpm) row.move({ bpm: r.now.bpm > 150 ? r.now.bpm / 2 : r.now.bpm, at: performance.now() / 1000, going: true });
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
  if (!r.ok) return say(r.error, true);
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
on('account:change', () => { askName(); drawMe(); });
dialog.addEventListener('close', () => { dialog.classList.remove('still'); sleeve.show(null); row.move({ going: false }); if (!S.roomCode) { tint(null); if (location.search.includes('room=') && !S.roomCode) history.replaceState(history.state, '', '/'); } });

function nameOk() {
  if ($('#joinNameField').hidden) return true; // the account has a name
  const name = $('#joinNameInput').value.trim();
  if (!name) { say('Type your name so friends know it’s you.', true); $('#joinNameInput').focus(); return false; }
  if (name !== S.myName) setMe({ name });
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
  const read = dialog.open && !fromIcon;
  if (dialog.open) dialog.close();
  // The first room that isn't their own. Whoever came by an invitation has just read it there.
  if (!wasTold() && !S.offline && S.role !== 'owner') { store.set('jam:told', '1'); if (!read) toast(TRUST, { ms: 9000 }); }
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

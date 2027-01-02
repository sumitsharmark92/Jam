// The app's first page: the same dark room as on the homepage (src/front), for everybody, also for people who've been here before.
// It asks one thing, a name, and leads into a room. What's already theirs is behind the word "You" (features/you).
// Sends: room:create, room:join, join:open, party:plan, offline:open, you:open, account:open
// Listens: app:ready, view:change, room:entered, room:left, room:error, live:waiting, me:change, account:change, account:gone,
//          calm:change, rooms:news, friends:seen
import './home.css';
import { again, figure, hush, pills, putAway, toScene } from '../../front/index.js';
import { $, $$, btn, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { mayJoin } from '../../core/account.js';
import { liveUrl, socket } from '../../core/socket.js';
import { currentView, go } from '../../core/views.js';
import { cover, tint } from '../../ui/art.js';
import { face, lookOf } from '../../ui/faces.js';
import { toast } from '../../ui/toast.js';
import { clientId, session } from '../../utils/storage.js';
import { changed } from '../../utils/changed.js';
import { setMe } from '../me/index.js';

const page = document.documentElement;
const myName = () => S.profile?.name || S.myName || '';

// ---------- start and join ----------
/** Any name will do, also one that somebody else has. Once said, it's never asked for again. */
const takeName = (name = pill.name()) => { if (name && !S.profile && name !== S.myName) setMe({ name }); };
const pill = pills({
  live: liveUrl,
  wear: art => { if (!S.roomCode) tint(art ? { art } : null); },
  start(name) { takeName(name); hush(); emit('room:create', { opening: true }); },
  // Both inside the tap, so that the music may start. Without a name the invitation asks for it.
  join(code, name) { takeName(name); hush(); if (name) return emit('room:join', code); pill.busy(false); emit('join:open', code); },
});
for (const field of $$('.f-pill [data-is=name]')) field.addEventListener('change', () => takeName());
const first = run => () => { takeName(); hush(); run(); };
$('#frontPlan').onclick = first(() => emit('party:plan'));
$('#frontOffline').onclick = first(() => emit('offline:open'));
$('#frontMe').onclick = first(() => emit('you:open'));

// Whoever goes straight into a room doesn't see this page on the way (src/early.js). Here the way ends, in the room or not.
const arrived = () => { page.classList.remove('going'); pill.busy(false); };
on('room:entered', () => { arrived(); hush(); pill.fill({ code: '' }); again(); setText(home, `Back to ${S.room.name}`); });
let out = false; // just came out of a room
on('room:left', () => { $('#frontBack').hidden = true; again(); out = currentView() === 'room'; });
on('view:change', view => { putAway(view !== 'home'); if (out && view === 'home') toScene(0, { jump: true }); out = false; }); // back where the name and the code stand
on('calm:change', again);
on('live:waiting', () => page.classList.remove('going')); // the live server has to get up first: a song plays meanwhile, and they can look around
const NO_NET = 'No internet?';
const offline = () => pill.say(NO_NET, { key: ['Start without it', first(() => emit('offline:open'))] });
on('room:error', ({ message, reason, code }) => {
  arrived();
  if (!code && reason === 'offline' && navigator.onLine === false) offline(); else if (!code && message) pill.say(message, { wrong: true });
});
socket.on('connect_error', () => { if (!S.roomCode && navigator.onLine === false) offline(); });
socket.on('connect', () => { if ($('.f-note').textContent.startsWith(NO_NET)) pill.say(); });

/** They pressed it on the homepage already (src/welcome/main.js). */
function fromHomepage() {
  const what = session.get('jam:go');
  session.del('jam:go');
  if (S.room || !what) return;
  if (what === 'party') emit('party:plan'); else if (what === 'offline') emit('offline:open'); else if (myName()) emit('room:create', { opening: true }); else arrived();
}

// ---------- you ----------
/** Your name is in the field, and your figure stands in the middle. */
function drawMe() {
  const name = mayJoin() ? myName() : '';
  page.classList.toggle('known', !!name); // (before the program is here, src/early.js says it)
  if (name && name !== pill.name()) pill.fill({ name });
  for (const field of $$('.f-pill [data-is=name]')) field.readOnly = !!S.profile; // an account has its name from somewhere else
  figure(lookOf({ face: S.myFace, pid: S.myPid || clientId }));
  $('#frontMe').replaceChildren(face({ name, face: S.myFace, photo: S.profile?.photo, pid: S.myPid || clientId, me: true }, 24), 'You', friendsOn ? el('span', 'f-news') : '');
}
let friendsOn = 0;
on('friends:seen', list => {
  const n = list.filter(f => f.now?.song).length;
  if (n === friendsOn) return;
  friendsOn = n;
  $('#frontMe').title = n ? `${n === 1 ? '1 friend is' : `${n} friends are`} listening` : '';
  drawMe();
});
on('me:change', drawMe);
on('account:change', () => { pill.busy(false); drawMe(); });
on('account:gone', () => toast('No more passwords: your name is enough now. Your songs and playlists are still on this phone.', { ms: 9000 }));

// ---------- a room of yours that's on right now: back in with one tap ----------
on('rooms:news', rooms => {
  const box = $('#frontBack'), best = !S.roomCode && rooms.filter(r => r.people > 0 && r.now).sort((a, b) => b.people - a.people)[0];
  box.hidden = !best;
  if (!best || !changed('front-back', [best.code, best.name, best.people, best.now.title, best.now.art])) return;
  box.replaceChildren(cover(best.now, { small: true, lazy: false }), el('span', 'grow cut', el('b', 'cut', best.name), el('span', 'line cut', `${best.people} inside, ${best.now.title}`)), el('span', 'go', 'Join'));
  box.onclick = first(() => emit('room:join', best.code));
});
// Somebody who's in a room and has come to look at this page: the last scene leads back.
const home = btn('f-key f-home', '', () => go('room', { focus: true }));
$('.f-last').append(home);

// On a site with accounts, somebody who has none gets one first.
for (const [id, cls, text, step] of [['signUpBtn', 'btn primary big', 'Create your account', 'up'], ['signInBtn', 'btn big', 'Sign in', 'in']]) {
  const b = btn(cls, text, () => emit('account:open', { step }));
  b.id = id;
  b.dataset.for = 'visitor';
  $('#frontDock').append(b);
}

on('app:ready', () => { drawMe(); fromHomepage(); });

// Room: create, join, leave and reconnect, and the shared room state every other feature draws from.
//
// Sends:   room:joining (inside the tap), room:entering, state, render, room:entered, room:rejoined,
//          room:left ({ message }), room:error ({ message, reason, code }), tick (4 times a second)
// Listens: room:create ({ roomName, privacy, source, then }), room:join (code), room:leave, leave:request
import './room.css';
import { $, $$, setText } from '../../ui/dom.js';
import { on, emit, request } from '../../core/bus.js';
import { S, can, people, waiting } from '../../core/state.js';
import { socket, ask, introduce, live } from '../../core/socket.js';
import { loadMe, mayJoin } from '../../core/account.js';
import { forgetClock, serverNow, syncClock } from '../../core/clock.js';
import { currentView, go } from '../../core/views.js';
import { toast } from '../../ui/toast.js';
import { openMenu } from '../../ui/menu.js';
import { tint } from '../../ui/art.js';
import { clientId, session as tabSession, rememberRoom } from '../../utils/storage.js';
import { resetChanged } from '../../utils/changed.js';
import { afterPicture } from '../../utils/frame.js';
import { positionAt } from '../../../shared/timeline.js';
import { unpack } from '../../../shared/parcel.js';
import { nowPlaying, whereAmI, position, stopForMe } from '../../engine/index.js';
import { inOneMeetApp, keepYouTubeOnScreen } from '../../engine/background.js';
import { linkFor, partyParams } from '../party/store.js';
import { endShow, startShow } from '../show/index.js';
import { canReport } from '../safety/index.js';

const HOME_TITLE = document.title;
const OFFLINE = { ok: false, reason: 'offline', error: 'Can’t reach OneMeet. Check your connection and try again.' };
const identity = () => ({ name: S.profile?.name || S.myName || 'Guest', face: S.myFace, clientId, session: S.session, packed: 1 });
let revs = {}, pass = '';
const known = new Map(); // what the server has sent us once (see shared/parcel.js)
let early = null;        // news that arrives while we're still on our way in
let entering = false;    // the room is being drawn for the first time; the music waits for that
let seen = '';           // the last message we got
socket.on('pass', p => { if (p.code === S.roomCode) pass = p.pass; }); // my role changed
socket.on('chat', m => { if (m.id) seen = m.id; });
const lastOf = messages => messages.findLast(m => m.id)?.id;

// ---------- state: the server sends slices, newest one wins ----------
function merge(msg, fresh = false) {
  if (fresh) { S.room = { code: msg.code }; revs = {}; }
  const { slices, whole } = unpack(msg, known);
  if (!whole) catchUp();
  for (const [name, data] of Object.entries(slices)) {
    if (msg.rev < (revs[name] || 0)) continue; // older than what we have: it arrived late
    revs[name] = msg.rev;
    Object.assign(S.room, data);
  }
  const me = S.room.users?.find(u => u.id === socket.id);
  if (me) { S.role = me.role; S.isCtl = me.role !== 'member'; S.myPid = me.pid; }
  S.myId = socket.id;
  draw();
  emit('render');
  if (!entering) emit('state', S.room);
}
/** A list named something we never got (it was lost on the way): ask for the room as it is now. */
let catching = false;
async function catchUp() {
  if (catching) return;
  catching = true;
  const r = await ask('room:state');
  catching = false;
  if (r?.ok && S.room && r.state.code === S.roomCode) merge(r.state);
}
/** Whoever is coming in already gets the room's news, a moment before the room itself. */
function mergeEarly() { const list = early || []; early = null; for (const m of list) if (S.room && m.code === S.roomCode) merge(m); }
function draw() {
  const r = S.room, n = people().length;
  setText($('#roomName'), r.name);
  setText($('#roomPeople'), n === 1 ? 'Just you so far' : `${n} ${waiting() ? 'here' : 'listening'}`);
  document.body.classList.toggle('is-host', S.isCtl);
  // Parts marked for hosts, for whoever may play music, for guests or the owner in any feature's HTML.
  $$('.host-only').forEach(b => { b.hidden = !S.isCtl; });
  $$('.player-only').forEach(b => { b.hidden = !can('play'); });
  $$('.guest-only').forEach(b => { b.hidden = S.isCtl; });
  $$('.owner-only').forEach(b => { b.hidden = S.role !== 'owner'; });
  recolor();
}
let tinted = '';
function recolor() {
  const m = nowPlaying(), key = `${m?.id}|${m?.hidden}|${m?.art}|${S.room?.theme}`;
  if (key === tinted) return;
  tinted = key;
  tint(m, S.room?.theme);
  document.title = m && !m.hidden ? `${m.title}, ${S.room.name}` : S.room ? `${S.room.name} on OneMeet` : HOME_TITLE;
}
on('engine:change', () => S.room && recolor());

// ---------- in and out ----------
function enter(res, { then = null, code = '' } = {}) {
  if (!res?.ok) { mergeEarly(); return emit('room:error', { message: res?.error ?? 'Something went wrong. Try again.', reason: res?.reason || '', code }); }
  S.roomCode = res.state.code;
  S.myPid = res.pid;
  pass = res.pass;
  seen = lastOf(res.messages) || '';
  document.body.classList.add('in-room');
  resetChanged();
  entering = true;
  emit('room:entering', res);
  merge(res.state, true);
  mergeEarly();
  tabSession.set('jam:in', S.roomCode);
  if (!S.offline) rememberRoom(S.roomCode, S.room.name);
  const party = linkFor(S.roomCode);
  history.replaceState(history.state, '', S.offline ? '/' : `/?room=${S.roomCode}${party ? `&${party}` : ''}`);
  go('room', { focus: true });
  emit('room:entered', res);
  // Drawing a whole room takes a slow phone a moment, and a song that's started before that comes out late. So the picture
  // comes first, and then the player starts where the room is by then.
  afterPicture(() => { entering = false; if (S.room) emit('state', S.room); });
  if (then) then();
}
const CANCELLED = { ok: false, reason: 'cancelled', error: '' };
async function knock(event, payload, song = null) {
  emit('room:joining'); // inside the tap: this is what lets the browser play sound later
  emit('live:song', song);
  const up = await live();
  if (up !== true) return up === 'cancelled' ? CANCELLED : OFFLINE;
  const me = await introduce();
  if (me !== true) return me;
  early = [];
  let r = await ask(event, { ...identity(), ...payload });
  if (r?.reason === 'sign_in' && await introduce({ again: true }) === true) r = await ask(event, { ...identity(), ...payload }); // it had forgotten us
  return r?.offline ? OFFLINE : r;
}
/** Everyone in a room has an account. Whoever doesn't makes one first, and then goes where they were going. */
const withAccount = (why, code, then) => (mayJoin() ? then() : emit('account:open', { why, then, cancelled: () => emit('room:error', { ...CANCELLED, message: '', code }) }));
/** Friends have to see who it is, so a room starts with a name. */
const named = then => (S.myName || S.profile || S.offline ? then() : emit('me:open', { why: 'What should friends call you? Any name works.', then }));
on('room:create', (o = {}) => withAccount('to start a room', '', () => named(async () => enter(await knock('room:create', { roomName: o.roomName || '', privacy: o.privacy || 'private', source: o.source, plan: o.plan }, o.song), o))));
on('room:join', code => withAccount('to join', code, async () => enter(await knock('room:join', { code, party: partyParams(code) }), { code })));

function goOut(message = '') {
  entering = false;
  S.room = null; S.roomCode = null; S.isCtl = false; S.role = 'member'; tinted = '';
  document.body.classList.remove('in-room', 'is-host', 'sheet');
  $$('dialog[open]').forEach(d => d.close());
  known.clear();
  tabSession.del('jam:in');
  history.replaceState({ view: 'home' }, '', '/');
  document.title = HOME_TITLE;
  tint(null);
  emit('room:left', { message });
  if (currentView() === 'room') go('home', { replace: true });
}
function leave() { socket.emit('room:leave', {}); goOut(); }
on('room:leave', leave);
export const askToLeave = () => { if (!request('leave:request')) leave(); };
socket.on('room:kicked', ({ by }) => { goOut(); toast(`${by} removed you from the room.`, { ms: 6000 }); });
on('offline:lost', () => { goOut(); toast('Lost your friend’s phone. Scan again to come back in.', { ms: 6000 }); });
socket.on('account:closed', () => { goOut(); toast('This account can’t be in rooms any more.', { ms: 8000 }); loadMe(); });
on('account:ended', () => { if (S.roomCode && !S.offline) leave(); });
socket.on('room:ended', ({ by }) => { goOut(); toast(`${by} ended the room. Thanks for listening!`, { ms: 6000 }); });

// ---------- live updates and coming back ----------
socket.on('state', msg => { if (early) early.push(msg); else if (S.room && msg.code === S.roomCode) merge(msg); });
socket.on('room:sync', ({ state, messages, unsaid }) => { if (S.room && state.code === S.roomCode) { merge(state); emit('room:synced', { messages, unsaid }); } }); // the server missed some news for a moment

/** Coming back: who we were, what's playing here, and what we still know, so only the rest is sent. */
const mySide = () => ({ pass, was: S.myId, now: whereAmI(), seen, known: [...known.keys()].slice(-400) });
/** The whole room as we know it. A server that lost it (a restart, or its storage is gone) sets it up again from this. */
function ourRoom() {
  const r = S.room, keep = t => t && { id: t.id, src: t.src, ref: t.ref, type: t.type, url: t.url, videoId: t.videoId, title: t.title, author: t.author, duration: t.duration, live: t.live, art: t.art, artBig: t.artBig, by: t.by, byPid: t.byPid, auto: t.auto, size: t.size, mime: t.mime };
  const at = whereAmI();
  const all = [r.media, ...r.queue, ...r.auto].filter(Boolean);
  const i = Math.max(0, all.findIndex(t => t.id === at?.id)), gone = new Set(all.slice(0, i + 1).map(t => t.id));
  return {
    coming: r.plan?.coming, name: r.name, theme: r.theme, settings: r.settings,
    media: r.media?.hidden ? null : keep(all[i]), queue: r.queue.filter(t => !gone.has(t.id)).map(keep), auto: r.auto.filter(t => !gone.has(t.id)).map(keep),
    playing: at ? at.playing : r.playing, position: at ? at.position : positionAt(r, serverNow()),
  };
}
let backing = false;
async function comeBack() {
  if (!S.roomCode || backing || S.myId === socket.id) return;
  backing = true;
  early = [];
  const code = S.roomCode;
  const knockAgain = more => ask('room:join', { code, ...identity(), restore: { ...mySide(), ...more }, party: partyParams(code) });
  let r = await knockAgain();
  if (r?.reason === 'sign_in' && await introduce({ again: true }) === true) r = await knockAgain();
  if (r?.reason === 'lost' && S.roomCode === code) r = await knockAgain(ourRoom());
  backing = false;
  if (S.roomCode !== code || !r?.ok) early = null;
  if (S.roomCode !== code) return;
  if (r?.offline) return void setTimeout(comeBack, 1500);
  if (!r?.ok) {
    if (['slow_down', 'accounts_down', 'sign_in'].includes(r?.reason) && mayJoin()) return void setTimeout(comeBack, 5000); // the music plays on meanwhile
    goOut();
    return toast(r?.reason === 'not_found' ? 'That room has ended.' : r?.error || 'Lost the room.', { ms: 6000 });
  }
  forgetClock();
  pass = r.pass;
  seen = lastOf(r.messages) || seen;
  merge(r.state, true);
  mergeEarly();
  document.body.classList.remove('offline');
  emit('room:rejoined', r);
  syncClock();
}
socket.on('connect', () => { if (S.roomCode) comeBack(); });
let offTimer;
socket.on('disconnect', reason => {
  clearTimeout(offTimer);
  offTimer = setTimeout(() => { if (!socket.connected && S.roomCode) { document.body.classList.add('offline'); emit('render'); } }, 1500); // short gaps aren't worth mentioning
  if (reason === 'io server disconnect') socket.connect();
});
window.addEventListener('online', () => { if (!socket.connected) socket.connect(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !socket.connected) socket.connect(); });
// Everyone may touch the music, so the others hear who it was.
socket.on('player:by', ({ name, did } = {}) => { if (S.room && name) toast(did === 'pause' ? `${name} paused the music` : `${name} went to the next song`); });
socket.on('hello', ({ version }) => {
  if (version && version !== __VERSION__) toast('OneMeet has been updated.', { action: { label: 'Refresh', run: () => location.reload() }, ms: 15000 });
});

setInterval(() => { if (S.room && !document.hidden) emit('tick'); }, 250);

// ---------- the room's own bar ----------
$('#roomDown').onclick = () => go('home');
$('#roomId').onclick = () => emit('tab:show', 'people');
const myScreen = () => !!S.room.sharerId && (S.room.sharerId === socket.id || S.room.sharer?.pid === S.myPid); // from here, or from a phone of mine
$('#roomMenuBtn').onclick = e => openMenu(e.currentTarget, [
  { label: S.isCtl ? 'Room settings' : 'Settings', icon: 'gear', run: () => emit('settings:open') },
  { label: 'Listening options', icon: 'device', run: () => emit('listening:open') },
  S.isCtl && (S.room.show ? { label: 'End the show', icon: 'mic', run: endShow } : { label: 'Go on air', icon: 'mic', run: startShow }),
  S.isCtl && !S.offline && !$('#inviteCall').hidden && { label: 'Call people back', icon: 'bell', run: () => emit('call:open') },
  (S.isCtl || S.room.loud) && { label: 'Loud mode', icon: 'volume', run: () => emit('loud:open') },
  { label: 'Dance floor', icon: 'dance', run: () => emit('floor:open') },
  { label: 'Big screen', icon: 'big', run: () => emit('big:toggle') },
  can('add') && { label: 'Watch a film together', icon: 'film', run: () => emit('film:open') },
  { label: myScreen() ? 'Stop sharing your screen' : 'Share your screen', icon: 'screen', run: () => emit('screen:press') },
  { label: 'Room recap', icon: 'recap', run: () => emit('recap:open') },
  canReport() && S.role !== 'owner' && { label: 'Report this room', icon: 'flag', run: () => emit('report:open', { kind: 'room', name: S.room.name }) },
  inOneMeetApp() && nowPlaying()?.type === 'youtube' && nowPlaying()?.videoId && {
    label: 'Keep this video if I switch apps',
    icon: 'screen',
    run: () => {
      const item = nowPlaying();
      if (!item?.videoId) return;
      const at = position();
      stopForMe('me');
      keepYouTubeOnScreen(item.videoId, at);
    },
  },
  '-',
  { label: 'Leave room', icon: 'leave', run: askToLeave, danger: true },
], { label: 'Room options' });

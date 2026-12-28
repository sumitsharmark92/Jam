// Friends: see what they're listening to right now, and join them or ask to.
// You become friends in a room (People, then "Add as a friend"), and both have to say yes.
// Sends: friends:seen (who they are, and what each is doing now). Listens: app:ready, view:change, room:entered, room:left, render, engine:change, me:change, friends:change
import './friends.css';
import { $, btn, confirmDialog, el } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, people } from '../../core/state.js';
import { ask, reply, socket } from '../../core/socket.js';
import { currentView } from '../../core/views.js';
import { openMenu } from '../../ui/menu.js';
import { face } from '../../ui/faces.js';
import { knock } from '../../ui/knock.js';
import { toast } from '../../ui/toast.js';
import { isPlaying, nowPlaying } from '../../engine/index.js';
import { needName } from '../me/index.js';
import { pidBlocked } from '../safety/index.js';
import { addFriend, friends, isFriend, openness, removeFriend, renameFriend, showing } from './store.js';

const here = new Map();            // friendship key -> Map(their connection -> what they're doing)
let ids = new Map();               // the server's name for a friendship -> key
const asked = new Map();           // key -> when I asked, so the button can say so
const idFor = key => [...ids].find(([, k]) => k === key)?.[0];

// ---------- telling them ----------
function mine() {
  if (!showing()) return null;
  if (!S.room) return { open: 'ask' };
  const m = nowPlaying();
  return {
    room: S.room.name, people: people().length, playing: isPlaying(), open: S.room.settings.locked ? '' : openness(), code: S.roomCode,
    song: m?.hidden ? { title: 'Guess the Song' } : m ? { title: m.title, author: m.author, art: m.art } : null,
  };
}
const who = () => ({ name: S.profile?.name || S.myName || 'Someone', face: S.myFace });
async function hello() {
  const list = friends();
  if (!socket.connected || (!list.length && !ids.size)) return;
  const r = await ask('friends:hello', { keys: list.map(f => f.key), ...who(), state: mine() });
  if (!r?.ok) return;
  ids = new Map(r.ids.map((id, i) => [id, list[i].key]));
  said = JSON.stringify(mine());
  for (const key of here.keys()) if (!list.some(f => f.key === key)) here.delete(key);
  early.splice(0).forEach(([event, d]) => handle(event, d));
  draw();
}
let said = '', timer;
function say() {
  if (!ids.size) return;
  clearTimeout(timer);
  timer = setTimeout(() => { const s = JSON.stringify(mine()); if (s === said) return; said = s; socket.emit('friends:say', { ...who(), state: mine() }); }, 1200);
}
socket.on('connect', () => { here.clear(); hello(); });
socket.on('disconnect', () => { here.clear(); draw(); });
for (const e of ['room:entered', 'room:left', 'render', 'engine:change', 'me:change']) on(e, say);
on('friends:change', () => { hello(); draw(); });

// ---------- hearing from them ----------
const early = []; // news can overtake the answer to "hello"
function handle(event, d) {
  const key = ids.get(d.f), f = friends().find(x => x.key === key);
  if (!f) { if (early.length < 50) early.push([event, d]); return; }
  if (event === 'gone') { here.get(key)?.delete(d.from); return draw(); }
  if (event === 'here') {
    if (!here.has(key)) here.set(key, new Map());
    if (d.state) here.get(key).set(d.from, d.state); else here.get(key).delete(d.from);
    renameFriend(key, d.name, d.face);
    if (d.hello && showing()) socket.emit('friends:say', { f: d.f, state: mine() });
    return draw();
  }
  if (!d.to || d.to === socket.id) note(f, d);
}
for (const e of ['here', 'gone', 'note']) socket.on(`friends:${e}`, d => handle(e, d));

const send = (f, to, kind, extra = {}) => ask('friends:note', { f: idFor(f.key), to, kind, ...extra });
async function note(f, { kind, from, code, room }) {
  if (kind === 'bye') { removeFriend(f.key); return; }
  if (kind === 'no') { asked.delete(f.key); draw(); return toast(`${f.name} can’t right now`); }
  if (kind === 'yes') {
    if (!asked.has(f.key)) return; // an answer to something I never asked
    asked.delete(f.key);
    if (code) { toast(`${f.name} said yes`); return S.roomCode === code ? undefined : emit('room:join', code); }
    // They want to jam: make a room, or bring them into mine.
    const bring = () => send(f, from, 'invite', { code: S.roomCode, room: S.room.name });
    return S.roomCode ? bring() : emit('room:create', { then: bring });
  }
  if (kind === 'invite') {
    if (jamming === f.key && code) { jamming = ''; return emit('room:join', code); } // I just said yes to them
    if (!code || code === S.roomCode) return;
    return knock({ who: f, text: `invites you to ${room || 'their room'}`, yes: 'Join', onYes: () => emit('room:join', code) });
  }
  const wantsIn = kind === 'ask';
  if (wantsIn && !S.roomCode) return send(f, from, 'no');
  const a = await knock({ who: f, text: wantsIn ? 'wants to join you' : 'wants to jam with you', yes: wantsIn ? 'Let them in' : 'Let’s go', onYes: () => { if (!wantsIn) emit('room:joining'); } });
  if (a === 'late') return;
  if (a === 'no') return send(f, from, 'no');
  if (wantsIn) return send(f, from, 'yes', { code: S.roomCode });
  if (S.roomCode) return send(f, from, 'invite', { code: S.roomCode, room: S.room.name });
  jamming = f.key;
  send(f, from, 'yes');
}
let jamming = '';

// ---------- becoming friends ----------
const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
const offered = new Map(); // key -> who I offered it to
export function friendItem(u) {
  if (isFriend(u.pid)) return { label: 'Remove as a friend', icon: 'x', run: () => drop(friends().find(f => f.pid === u.pid)) };
  return { label: 'Add as a friend', icon: 'heart', run: () => needName('Your friend will see this name.', async () => {
    const key = newKey();
    offered.set(key, u.pid);
    const r = await ask('friend:offer', { id: u.id, key });
    if (r?.ok) toast(`Asked ${u.name}. You’ll be friends when they say yes.`); else reply(r);
  }) };
}
socket.on('friend:offer', async ({ from, pid, name, face: f, key }) => {
  if (pidBlocked(pid)) return;
  if (isFriend(pid)) return ask('friend:accept', { id: from, key }).then(r => r?.ok && addFriend({ key, pid, name, face: f })); // they lost their list; we haven't
  if (await knock({ who: { pid, name, face: f }, text: 'wants to be friends. You’ll see what each other is playing.', yes: 'Yes' }) !== 'yes') return;
  const r = await ask('friend:accept', { id: from, key });
  if (!r?.ok) return reply(r);
  addFriend({ key, pid, name, face: f });
  toast(`You and ${name} are friends now`);
});
socket.on('friend:accepted', ({ pid, name, face: f, key }) => {
  if (offered.get(key) !== pid) return; // only an answer to my own question counts
  offered.delete(key);
  addFriend({ key, pid, name, face: f });
  toast(`You and ${name} are friends now`);
});
async function drop(f) {
  if (!f || !await confirmDialog({ title: `Remove ${f.name} as a friend?`, text: 'You won’t see what each other is playing any more.', yes: 'Remove', danger: true })) return;
  for (const to of here.get(f.key)?.keys() || []) send(f, to, 'bye');
  removeFriend(f.key);
}

// ---------- what I see ----------
/** What a friend is doing: the device with music on counts most. */
function doing(f) {
  const all = [...(here.get(f.key) || [])].map(([id, s]) => ({ id, ...s }));
  return all.sort((a, b) => (!!b.song + !!b.playing) - (!!a.song + !!a.playing))[0] || null;
}
export const friendsOnline = () => friends().map(f => ({ ...f, now: doing(f) })).filter(f => f.now);
function act(f) {
  const { now } = f, inHere = S.room?.users.some(u => u.pid === f.pid), waiting = Date.now() - (asked.get(f.key) || 0) < 30000;
  if (!now || inHere) return null;
  const go = async kind => {
    emit('room:joining'); // inside the tap, so music may start when they say yes
    asked.set(f.key, Date.now());
    draw();
    reply(await send(f, now.id, kind));
    setTimeout(draw, 30500);
  };
  if (waiting) { const b = btn('btn small', 'Asked'); b.disabled = true; return b; }
  if (now.room && now.open === 'join' && now.code) return btn('btn small primary', 'Join', () => emit('room:join', now.code));
  if (now.room && now.open) return btn('btn small', 'Ask to join', () => needName('Your friend will see this name.', () => go('ask')));
  if (now.room) return null;
  return btn('btn small', S.roomCode ? 'Invite' : 'Ask to jam', () => needName('Your friend will see this name.', () => (S.roomCode ? invite(f) : go('jam'))));
}
/** Asks an online friend into this room. */
export async function invite(f) {
  const now = f.now || doing(f);
  if (!now) return;
  const r = await send(f, now.id, 'invite', { code: S.roomCode, room: S.room.name });
  if (r?.ok) toast(`Invited ${f.name}`); else reply(r);
}
function line(f) {
  const { now } = f;
  if (!now) return 'Not here right now';
  if (S.room?.users.some(u => u.pid === f.pid)) return 'Here with you';
  if (!now.room) return 'Online';
  const others = now.people - 1, withWho = others > 0 ? ` with ${others} ${others === 1 ? 'other' : 'others'}` : '';
  return now.song ? `${now.playing ? '' : 'Paused: '}${now.song.title}${now.song.author ? ` by ${now.song.author}` : ''}` : `In ${now.room}${withWho}`;
}
let drawn = '';
function draw() {
  if (currentView() !== 'home') return;
  const list = friends().map(f => ({ ...f, now: doing(f) })).sort((a, b) => !!b.now - !!a.now || !!b.now?.song - !!a.now?.song);
  $('#friendsShelf').hidden = !list.length;
  emit('friends:seen', list);
  const sig = JSON.stringify([list, S.roomCode, [...asked].map(([k, t]) => [k, Date.now() - t < 30000]), S.room?.users.map(u => u.pid)]);
  if (sig === drawn) return;
  drawn = sig;
  $('#friendCards').replaceChildren(...list.slice(0, 12).map(f => {
    const pic = el('span', `friend-face${f.now ? ' on' : ''}`, face(f, 58)), more = btn('icon', '', () => openMenu(more, [
      f.now && S.roomCode && !S.room.users.some(u => u.pid === f.pid) && { label: 'Invite to this room', icon: 'invite', run: () => invite(f) },
      { label: 'Remove friend', icon: 'x', danger: true, run: () => drop(f) },
    ], { label: `Options for ${f.name}` }), { icon: 'dots', aria: `Options for ${f.name}` });
    more.setAttribute('aria-haspopup', 'menu');
    return el('li', `room-card friend${f.now ? '' : ' off'}`, pic, el('span', 'grow', el('b', 'cut', f.name), el('span', 'cut', line(f))), act(f), more);
  }));
}
on('app:ready', () => { hello(); draw(); });
on('view:change', draw);
on('room:left', draw);
on('render', draw);

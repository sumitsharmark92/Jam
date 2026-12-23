// History: the rooms you've been in during the last year, with their chat and songs, and a search through all of it.
// Everything comes from the database, which only hands out what you could see when you were there.
// Listens: history:open, view:change, view:back, account:change, blocked:change
import './history.css';
import { $, btn, confirmDialog, el, setText } from '../../ui/dom.js';
import { emit, on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { api, signedIn } from '../../core/account.js';
import { ask } from '../../core/socket.js';
import { currentView, go } from '../../core/views.js';
import { cover } from '../../ui/art.js';
import { face, nameColor } from '../../ui/faces.js';
import { openMenu } from '../../ui/menu.js';
import { toast } from '../../ui/toast.js';
import { fmt } from '../../utils/format.js';
import { ownFile } from '../../utils/media.js';
import { addSongs, skeletonRows, songRow } from '../songs/index.js';

let room = null, tab = 'chat', list = 'rooms', q = '', turn = 0;
let rooms = null, moreRooms = false; // what the list showed last, so coming back to it is instant

// ---------- dates in words ----------
const day = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function dayName(t) {
  const ago = Math.round((day(Date.now()) - day(t)) / 86400000), d = new Date(t);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
const inside = t => dayName(t).replace(/^(Today|Yesterday)$/, w => w.toLowerCase()); // in the middle of a sentence
const span = r => (day(r.since) === day(r.last) ? `${dayName(r.since)}, ${clock(r.since)} to ${clock(r.last)}` : `${dayName(r.since)} to ${inside(r.last)}`);
const many = (n, one, more) => (n === 1 ? `1 ${one}` : `${n} ${more}`);
const withWhom = r => { const others = r.count - 1, n = r.people.map(p => p.name); return others < 1 ? 'just you' : others === 1 ? `with ${n[0]}` : others === 2 ? `with ${n[0]} and ${n[1]}` : `with ${n[0]}, ${n[1]} and ${many(others - 2, 'other', 'others')}`; };

// ---------- pieces ----------
/** Up to four covers of what played there, as one picture. */
function mosaic(r) {
  const art = r.art.filter(a => /^https:/.test(a));
  if (art.length < 4) return cover({ title: r.name, author: r.name, art: art[0] });
  return el('span', 'cover mosaic', ...art.map(a => cover({ title: r.name, art: a }, { small: true })));
}
const trouble = (r, again) => el('div', 'empty', el('b', null, r.offline ? 'Couldn’t load that' : 'Something went wrong'), el('p', null, r.error), btn('btn small', 'Try again', again));
const empty = (title, text) => el('div', 'empty', el('b', null, title), el('p', null, text));
/** A list that grows from the bottom: "Show older" asks for the next page. */
function older(fill) { const b = btn('btn wide', 'Show older', async () => { b.disabled = true; b.textContent = 'Loading…'; await fill(b); }); return b; }

function message(m, { withRoom = false } = {}) {
  const name = el('b', null, m.mine ? 'You' : m.name);
  name.style.color = m.mine ? 'var(--accent)' : nameColor({ pid: m.user, name: m.name });
  const time = el('time', null, withRoom ? `${dayName(m.at)}, ${clock(m.at)}` : clock(m.at));
  time.dateTime = new Date(m.at).toISOString();
  const reacts = Object.entries(m.reactions || {}).map(([e, n]) => el('span', 'tag', `${e} ${n}`));
  const more = btn('icon', '', () => openMenu(more, m.mine
    ? [{ label: 'Delete this message', icon: 'trash', danger: true, run: async () => { if (!(await confirmDialog({ title: 'Delete your message?', text: 'It disappears for everyone.', yes: 'Delete', danger: true }))) return; const r = room && room.code === S.roomCode ? await ask('chat:delete', { id: m.id }) : null; const gone = r?.ok ? r : await api('message.delete', { id: m.id }); if (gone.ok) d.remove(); else toast(gone.error); } }]
    : [{ label: 'Report', icon: 'flag', run: () => emit('report:open', { kind: 'message', old: true, id: m.id, user: m.user, name: m.name, text: m.text }) }]), { icon: 'dots', small: true, aria: `Options for ${m.mine ? 'your' : `${m.name}’s`} message` });
  const d = el('li', 'hist-msg', face({ ...m, pid: m.user }, 32), el('div', 'grow', el('div', 'm-head', name, time), withRoom ? el('div', 'muted cut', m.roomName) : null, m.reply ? el('div', 'm-quote cut', `${m.reply.name}: ${m.reply.text}`) : null,
    el('div', 'm-text', m.pin ? el('span', 'm-at num', fmt(m.pin.t)) : null, m.text), reacts.length ? el('div', 'row', ...reacts) : null), more);
  if (withRoom) d.append(btn('hit', '', () => openRoom(m.room, { tab: 'chat', until: m }), { aria: `Open ${m.roomName} at this message` }));
  return d;
}
const playable = s => !ownFile(s) && s.src !== 'game';
function songLine(x, { withRoom = false } = {}) {
  const s = x.song, note = [`${withRoom ? `${dayName(x.at)}, ` : ''}${clock(x.at)}`, withRoom ? x.roomName : x.by ? `added by ${x.by}` : 'picked by autoplay'].join(', ');
  if (playable(s)) return songRow(s, { note });
  const li = el('li', 'song', cover(s, { small: true }), el('span', 'what', el('b', null, s.title), el('span', 'sub', el('span', null, s.author || 'From someone’s phone')), el('span', 'why', note)));
  return li;
}

// ---------- the list ----------
async function drawList() {
  const n = ++turn, body = $('#histBody');
  room = null;
  setText($('#histTitle'), 'Your rooms');
  $('#histSearch').hidden = false;
  $('#histMore').hidden = !rooms?.length;
  const seg = el('div', 'seg', ...[['rooms', 'Rooms'], ['songs', 'Songs']].map(([id, label]) => { const b = btn('', label, () => { list = id; drawList(); }); b.setAttribute('aria-pressed', String(list === id)); return b; }));
  if (q) return find(n);
  if (list === 'songs') {
    const ul = skeletonRows();
    body.replaceChildren(seg, ul);
    return page(n, body, seg, 'history.songs', {}, 'songs', x => songLine(x, { withRoom: true }), 'songs', 'No songs yet', 'Every song you hear in a room shows up here, for a year.');
  }
  const fill = () => {
    const ul = el('ul', 'lib-list', ...rooms.map(r => el('li', 'lib-item hist-room', mosaic(r), el('span', 'grow', el('b', 'cut', r.name), el('span', 'cut', `${dayName(r.last)}, ${withWhom(r)}`), el('span', 'cut', `${many(r.songs, 'song', 'songs')}, ${many(r.messages, 'message', 'messages')}`)), btn('hit', '', () => openRoom(r.id), { aria: `Open ${r.name}, ${dayName(r.last)}` }))));
    body.replaceChildren(seg, rooms.length ? ul : empty('No rooms yet', 'Rooms you start or join show up here, with their chat and songs, for a year.'), ...(moreRooms ? [older(async () => { const r = await api('history.rooms', { before: rooms.at(-1).last }); if (r.ok) { rooms.push(...r.rooms); moreRooms = r.more; } else toast(r.error); if (n === turn) fill(); })] : []));
    $('#histMore').hidden = !rooms.length;
  };
  if (rooms) fill(); else body.replaceChildren(seg, skeletonRows());
  const r = await api('history.rooms');
  if (n !== turn) return;
  if (!r.ok) { if (!rooms) body.replaceChildren(seg, trouble(r, drawList)); return; }
  rooms = r.rooms; moreRooms = r.more;
  fill();
}
/** A paged list of messages or songs, newest first. */
async function page(n, body, head, action, args, key, line, cls, title, text) {
  const ul = el('ul', cls);
  let last = null;
  const next = async button => {
    const r = await api(action, { ...args, ...(last ? { before: last.at, before_id: last.id } : {}) });
    if (n !== turn) return;
    button?.remove();
    if (!r.ok) { if (last) { toast(r.error); body.append(older(next)); } else body.replaceChildren(...[head, trouble(r, () => (room ? openRoom(room.id, { tab, quiet: true }) : drawList()))].filter(Boolean)); return; }
    if (!last) body.replaceChildren(...[head, r[key].length ? ul : empty(title, text)].filter(Boolean));
    ul.append(...r[key].map(line));
    last = r[key].at(-1) || last;
    if (r.more) body.append(older(next));
  };
  await next();
}

// ---------- finding something ----------
let typing;
async function find(n) {
  const body = $('#histBody');
  body.replaceChildren(skeletonRows(4));
  const [chat, songs] = await Promise.all([api('history.chat', { q }), api('history.songs', { q })]);
  if (n !== turn) return;
  if (!chat.ok || !songs.ok) return body.replaceChildren(trouble(chat.ok ? songs : chat, drawList));
  const part = (title, cls, items) => (items.length ? el('section', 'hist-found', el('h2', null, title), el('ul', cls, ...items)) : null);
  const found = [part('Songs', 'songs', songs.songs.slice(0, 20).map(x => songLine(x, { withRoom: true }))), part('Messages', 'hist-chat', chat.messages.slice(0, 40).map(m => message(m, { withRoom: true })))].filter(Boolean);
  body.replaceChildren(...(found.length ? found : [empty('Nothing found', `No message or song from your rooms has “${q}” in it.`)]));
}
$('#histQ').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { const v = $('#histQ').value.trim(); if (v !== q) { q = v; drawList(); } }, 350); });
$('#histSearch').addEventListener('submit', e => { e.preventDefault(); clearTimeout(typing); q = $('#histQ').value.trim(); drawList(); $('#histQ').blur(); });

// ---------- one room ----------
async function openRoom(id, { tab: which = 'chat', until = null, quiet = false } = {}) {
  if (!quiet) { history.pushState({ view: 'history', room: id }, ''); $('#view').scrollTop = 0; }
  tab = which;
  const n = ++turn, body = $('#histBody'), known = rooms?.find(r => r.id === id);
  $('#histSearch').hidden = true;
  $('#histMore').hidden = false;
  room = { id, ...(known || {}) };
  setText($('#histTitle'), known?.name || 'Room');
  body.replaceChildren(skeletonRows(5));
  const r = await api('history.room', { room: id });
  if (n !== turn) return;
  if (!r.ok) return body.replaceChildren(trouble(r, () => openRoom(id, { tab, quiet: true })));
  room = r.room;
  setText($('#histTitle'), room.name);
  if (!quiet) $('#histTitle').focus({ preventScroll: true });
  const head = el('div', 'hist-head',
    el('p', 'muted', `${span(room)}.`),
    el('ul', 'hist-people', ...room.people.map(p => el('li', null, face({ ...p, pid: p.user }, 32), el('span', null, p.user === S.account?.user ? 'You' : p.name)))),
    room.ended || room.code === S.roomCode ? null : el('div', 'lib-acts', btn('btn', 'Go to this room', () => emit('join:open', room.code), { icon: 'room' })),
    el('div', 'seg', ...[['chat', 'Chat'], ['songs', 'Songs']].map(([k, label]) => { const b = btn('', label, () => openRoom(id, { tab: k, quiet: true })); b.setAttribute('aria-pressed', String(tab === k)); return b; })));
  if (tab === 'songs') {
    await page(n, body, head, 'history.songs', { room: id }, 'songs', x => songLine(x), 'songs', 'No songs', 'Nothing played while you were here.');
    if (n !== turn) return;
    const all = async () => { const got = await api('history.songs', { room: id }); const songs = (got.songs || []).map(x => x.song).filter(playable).reverse(); if (songs.length) addSongs(songs, S.roomCode ? 'queue' : 'now'); };
    if (body.querySelector('.song .hit')) head.after(el('div', 'lib-acts', btn('btn primary', S.roomCode ? 'Add these to the queue' : 'Play these again', all, { icon: S.roomCode ? 'plus' : 'play' })));
    return;
  }
  // The chat reads from the oldest down, like a chat; older pages go on top.
  const ul = el('ul', 'hist-chat');
  let last = until ? { at: until.at, id: `${until.id}~` } : null, first = true;
  const next = async button => {
    const got = await api('history.chat', { room: id, ...(last ? { before: last.at, before_id: last.id } : {}) });
    if (n !== turn) return;
    if (!got.ok) { if (first) body.replaceChildren(head, trouble(got, () => openRoom(id, { tab, quiet: true }))); else { toast(got.error); button.disabled = false; button.textContent = 'Show older'; } return; }
    const rows = got.messages.map(m => message(m)), box = $('#view'), from = box.scrollHeight;
    rows.forEach((row, i) => { row.dataset.day = day(got.messages[i].at); });
    if (first) {
      body.replaceChildren(head, got.messages.length ? ul : empty('No messages', 'Nobody wrote anything while you were here.'));
      if (until) body.append(btn('btn wide', 'Show the newest', () => openRoom(id, { tab, quiet: true })));
    }
    ul.prepend(...rows.reverse());
    drawDays(ul);
    button?.remove();
    last = got.messages.at(-1) || last;
    if (got.more) head.after(older(next));
    if (first && until) { const hit = ul.lastElementChild; hit?.classList.add('found'); hit?.scrollIntoView({ block: 'center' }); } else if (!first) box.scrollTop += box.scrollHeight - from;
    first = false;
  };
  await next();
}
/** "Yesterday", "12 December": a line wherever the day changes. */
function drawDays(ul) {
  ul.querySelectorAll('.hist-day').forEach(x => x.remove());
  let was = '';
  for (const li of [...ul.children]) { if (li.dataset.day !== was) { was = li.dataset.day; li.before(el('li', 'hist-day', dayName(Number(was)))); } }
}

// ---------- the bar on top ----------
$('#histBack').onclick = () => history.back();
$('#histMore').onclick = e => openMenu(e.currentTarget, room ? [
  !room.ended && room.code !== S.roomCode && { label: 'Go to this room', icon: 'room', run: () => emit('join:open', room.code) },
  { label: 'Remove from my history', icon: 'trash', danger: true, run: forget },
] : [{ label: 'Clear my whole history', icon: 'trash', danger: true, run: forgetAll }], { label: 'Options' });
async function forget() {
  if (!(await confirmDialog({ title: `Remove “${room.name}”?`, text: 'Its chat and songs leave your history. Friends who were there keep theirs.', yes: 'Remove', danger: true }))) return;
  const { id } = room, r = await api('history.forget', { room: id });
  if (!r.ok) return toast(r.error);
  rooms = rooms?.filter(x => x.id !== id) || null;
  history.back();
}
async function forgetAll() {
  if (!(await confirmDialog({ title: 'Clear your whole history?', text: 'Every room, with its chat and songs, leaves your history. Friends who were there keep theirs. This can’t be undone.', yes: 'Clear it', danger: true }))) return;
  const r = await api('history.clear');
  if (!r.ok) return toast(r.error);
  rooms = []; moreRooms = false;
  drawList();
}
on('history:open', () => { if (!signedIn()) return emit('account:open', { then: () => emit('history:open') }); q = ''; $('#histQ').value = ''; go('history', { focus: true }); });
on('view:change', v => { if (v === 'history') { if (history.state?.room) openRoom(history.state.room, { quiet: true }); else drawList(); } else turn++; });
on('view:back', s => { if (s.view === 'history' && currentView() === 'history') { if (s.room) openRoom(s.room, { quiet: true }); else drawList(); } });
on('account:change', () => { if (!signedIn()) { rooms = null; if (currentView() === 'history') go('home', { replace: true }); } });
on('account:in', () => { rooms = null; });
on('blocked:change', () => { if (currentView() === 'history' && room) openRoom(room.id, { tab, quiet: true }); });

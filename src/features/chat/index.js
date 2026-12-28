// Chat: messages never get lost (they wait in an outbox and retry), replies, @mentions, links, typing.
// Sends: chat:message ({ m, history }). Listens: room:joining, room:entering, room:entered, room:rejoined, room:synced, tab:change, render
import './chat.css';
import { $, btn, confirmDialog, el } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, can } from '../../core/state.js';
import { ask, reply, socket } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { face, nameColor } from '../../ui/faces.js';
import { store } from '../../utils/storage.js';
import { fmt } from '../../utils/format.js';
import { keyOf } from '../../utils/media.js';
import { nowPlaying, position, seekTo } from '../../engine/index.js';
import { panelVisible, showTab } from '../shell/index.js';
import { needName } from '../me/index.js';
import { isBlocked, pidBlocked, canReport } from '../safety/index.js';

const QUICK = ['❤️', '😂', '🔥', '👍', '😮', '😢'];
const EMOJI = ['😀', '😂', '🥹', '😍', '🥰', '😎', '🤩', '😭', '😮', '🤯', '🙌', '👏', '🔥', '❤️', '💜', '💯', '🎉', '🎶', '🎵', '🎧', '🎤', '🕺', '💃', '✨', '👀', '🤝', '🙏', '👍', '👎', '😴', '🤔', '🫶'];
const box = $('#messages'), input = $('#chatInput');
let unread = 0, replyTo = null, pinTo = null, flushing = false;
const waiting = new Map(); // cid -> bubble waiting for the server
const outbox = [];         // messages to send, in order

const visible = () => panelVisible('chat');
function drawUnread() { const c = $('#chatCount'); c.textContent = unread ? String(Math.min(unread, 99)) : ''; c.classList.toggle('new', unread > 0); $('#chatKey').textContent = c.textContent; $('#chatBtn').setAttribute('aria-label', unread ? `Chat, ${unread} new` : 'Chat'); }
const bottom = (force = false) => { if (force || box.scrollHeight - box.scrollTop - box.clientHeight < 160) box.scrollTop = box.scrollHeight; };
let told = null; // takes the message about a mention away: once the chat is open, it stands there anyway
const seen = () => { if (visible()) { unread = 0; drawUnread(); bottom(true); told?.(); told = null; } };
on('tab:change', seen);
document.addEventListener('visibilitychange', seen);

// ---------- building messages ----------
const first = n => String(n || '').split(/\s+/)[0].toLowerCase();
const myName = () => S.profile?.name || S.myName;
const mentionsMe = text => { const n = myName(); return !!n && [...String(text).matchAll(/@([\p{L}\p{N}_]+)/gu)].some(m => [first(n), n.toLowerCase().replace(/\s+/g, '')].includes(m[1].toLowerCase())); };
/** Text with clickable links and marked @mentions; never HTML. */
function rich(text) {
  const out = document.createDocumentFragment(), re = /(https?:\/\/[^\s<>"']+[^\s<>"'.,!?;:)\]])|(@[\p{L}\p{N}_]+)/gu;
  let last = 0;
  for (let m; (m = re.exec(text));) {
    out.append(text.slice(last, m.index));
    if (m[1]) { const a = el('a', null, m[1].length > 60 ? `${m[1].slice(0, 57)}…` : m[1]); a.href = m[1]; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow'; out.append(a); } else out.append(el('span', 'mention', m[2]));
    last = re.lastIndex;
  }
  out.append(text.slice(last));
  return out;
}
const onlyEmoji = t => t.length <= 14 && /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\s)+$/u.test(t) && !/\d/.test(t);

function build(m, { sending = false } = {}) {
  if (m.system) { const d = el('div', `msg note kind-${m.kind || 'info'}`, m.text); d.dataset.ts = m.ts; return d; }
  const mine = m.pid === S.myPid, d = el('div', `msg${mine ? ' mine' : ''}${sending ? ' sending' : ''}${!mine && mentionsMe(m.text) ? ' tome' : ''}`);
  if (m.id) d.dataset.id = m.id;
  d.dataset.pid = m.pid; d.dataset.ts = m.ts;
  if (m.user) d.dataset.user = m.user;
  const name = el('b', null, mine ? 'You' : m.name);
  name.style.color = nameColor(mine ? { ...m, name: myName() } : m);
  const time = el('time', null, new Date(m.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  time.dateTime = new Date(m.ts).toISOString();
  d.append(face(m, 32), el('div', 'm-head', name, time));
  if (m.replyTo) d.append(el('div', 'm-quote cut', `${m.replyTo.name}: ${m.replyTo.text}`));
  d.append(el('div', `m-text${onlyEmoji(m.text) && !m.pin ? ' big' : ''}`, m.pin ? pinTag(m.pin) : null, rich(m.text)));
  if (!sending) { const r = el('div', 'm-reacts'); drawReacts(r, m.reactions, m.id); d.append(r, tools(m, mine)); }
  return d;
}
/** The second a remark is about. Who may play music can jump there. */
function pinTag(pin) {
  const here = () => { const m = nowPlaying(); return can('play') && m && keyOf(m) === pin.key; };
  return btn('m-at num', fmt(pin.t), () => (here() ? seekTo(Math.max(0, pin.t - 2)).then(reply) : toast(`At ${fmt(pin.t)} of “${pin.title}”`)), { aria: `At ${fmt(pin.t)} of ${pin.title}` });
}
const react = (id, emoji) => ask('chat:react', { id, emoji }).then(reply);
function drawReacts(r, reactions = {}, id) {
  r.replaceChildren(...Object.entries(reactions).filter(([, who]) => who.length).map(([e, who]) => { const b = btn('', `${e} ${who.length}`, () => react(id, e), { aria: `${e} ${who.length}${who.includes(S.myPid) ? ', including you' : ''}` }); b.setAttribute('aria-pressed', String(who.includes(S.myPid))); return b; }));
}
function tools(m, mine) {
  const bar = el('div', 'm-tools', ...QUICK.map(e => btn('', e, () => { react(m.id, e); close_(); }, { aria: `React ${e}` })), btn('', '', () => startReply(m), { icon: 'reply', small: true, aria: `Reply to ${m.name}` }));
  if (!mine && canReport()) bar.append(btn('', '', () => { close_(); emit('report:open', { kind: 'message', id: m.id, user: m.user, pid: m.pid, name: m.name, text: m.text }); }, { icon: 'flag', small: true, aria: `Report ${m.name}’s message` }));
  if (mine || S.isCtl) bar.append(btn('', '', async () => { if (await confirmDialog({ title: mine ? 'Delete your message?' : `Delete ${m.name}’s message?`, text: 'It disappears for everyone.', yes: 'Delete', danger: true })) ask('chat:delete', { id: m.id }).then(reply); }, { icon: 'trash', small: true, aria: 'Delete message' }));
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', `Message from ${m.name}`);
  return bar;
}
const close_ = () => box.querySelectorAll('.open').forEach(x => x.classList.remove('open'));
// On a phone, tap a message to show its tools.
box.addEventListener('click', e => {
  if (!matchMedia('(hover: none)').matches || e.target.closest('button, a')) return;
  const m = e.target.closest('.msg:not(.note)'), was = m?.classList.contains('open');
  close_();
  if (m && !was) m.classList.add('open');
});
const find = id => box.querySelector(`.msg[data-id="${CSS.escape(id)}"]`);
socket.on('chat:update', ({ id, reactions }) => { const m = find(id); if (m) { drawReacts(m.querySelector('.m-reacts'), reactions, id); bottom(); } });
function takeOut({ id }) {
  const m = find(id);
  if (m?.nextElementSibling?.classList.contains('cont') && !m.classList.contains('cont')) m.nextElementSibling.classList.remove('cont');
  m?.remove();
  drawEmpty();
}
socket.on('chat:removed', takeOut);
const drawEmpty = () => { $('#chatEmpty').hidden = !!box.querySelector('.msg:not(.note)'); };
/** Back-to-back messages from one person read as one block. */
function group(d, prev) {
  if (prev && !d.classList.contains('note') && !prev.classList.contains('note') && !d.querySelector('.m-quote') && prev.dataset.pid === d.dataset.pid && d.dataset.ts - prev.dataset.ts < 150000) d.classList.add('cont');
}

function add(m, history = false) {
  if (isBlocked(m)) return;
  if (m.cid && waiting.has(m.cid)) { // our own message coming back: settle its bubble
    const old = waiting.get(m.cid), now = build(m);
    waiting.delete(m.cid);
    const i = outbox.findIndex(o => o.cid === m.cid);
    if (i >= 0) outbox.splice(i, 1);
    if (old.classList.contains('cont')) now.classList.add('cont');
    old.replaceWith(now);
    return emit('chat:message', { m, history });
  }
  // Comings and goings fold into one line instead of filling the chat.
  const prev = box.lastElementChild;
  if (m.system && ['join', 'leave'].includes(m.kind) && prev?.dataset.folk && m.ts - prev.dataset.ts < 5 * 60000) {
    const who = t => t.replace(/ (joined|left)$/, '');
    const all = [...JSON.parse(prev.dataset.folk).filter(t => who(t) !== who(m.text)), m.text]; // only what each person did last
    prev.dataset.folk = JSON.stringify(all); prev.dataset.ts = m.ts;
    prev.textContent = all.length > 3 ? `${all.slice(-3).join(', ')} and ${all.length - 3} more` : all.join(', ');
    return;
  }
  const d = build(m);
  if (m.system && ['join', 'leave'].includes(m.kind)) d.dataset.folk = JSON.stringify([m.text]);
  group(d, prev);
  box.append(d);
  while (box.children.length > 220) box.firstChild.remove();
  drawEmpty();
  const mine = m.pid === S.myPid;
  bottom(mine);
  if (history) return;
  if (!m.system && !mine && !visible()) { unread++; drawUnread(); }
  if (!m.system && !mine && mentionsMe(m.text) && !visible()) notify(m);
  emit('chat:message', { m, history });
}
const early = []; // written while we were still on our way in
socket.on('chat', m => { if (S.roomCode) add(m); else if (early.push(m) > 50) early.shift(); });
on('room:joining', () => { early.length = 0; }); // the last words of a room we just left

/** A mention while you're elsewhere: a message here, or a phone notification if you've allowed them. */
function notify(m) {
  const text = m.text.slice(0, 80);
  if (document.hidden && store.get('jam:notify') === '1' && window.Notification?.permission === 'granted') {
    navigator.serviceWorker?.ready.then(r => r.showNotification(`${m.name} in ${S.room.name}`, { body: text, tag: 'mention', icon: '/icons/icon-192.png', data: { url: `/?room=${S.roomCode}` } })).catch(() => {});
  } else if (!document.hidden) told = toast(`${m.name}: ${text}`, { action: { label: 'Reply', run: () => { showTab('chat'); startReply(m); } } });
}

// ---------- sending ----------
export function sendChat(text) {
  text = String(text || '').trim();
  if (!text || !S.roomCode) return;
  const item = { cid: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text, replyTo: replyTo?.id || null, pin: pinTo };
  const d = build({ pid: S.myPid, name: myName(), face: S.myFace, photo: S.profile?.photo, text, ts: Date.now(), replyTo, pin: pinTo && { t: pinTo.at, key: pinTo.key, title: pinTo.title } }, { sending: true });
  group(d, box.lastElementChild);
  waiting.set(item.cid, d);
  box.append(d);
  drawEmpty(); bottom(true); stopReply(); stopPin();
  outbox.push(item);
  flush();
}
function flush() {
  if (flushing || !socket.connected || !S.roomCode || !outbox.length) return;
  flushing = true;
  const item = outbox[0];
  socket.timeout(8000).emit('chat:send', item, (err, r) => {
    flushing = false;
    if (outbox[0] !== item) return flush();                    // the echo already settled it
    if (err || r?.reason === 'no_room') return void setTimeout(flush, 1500); // no answer: try again
    if (r?.retryAfter) return void setTimeout(flush, Math.min(5000, r.retryAfter + 50)); // slow down, don't drop
    outbox.shift();
    const d = waiting.get(item.cid);
    if (r?.ok) {
      if (r.guessed || r.wrong) { waiting.delete(item.cid); d?.remove(); drawEmpty(); toast(r.guessed ? 'Correct!' : 'Not that one'); } else if (d) d.classList.remove('sending');
    } else if (d) {
      waiting.delete(item.cid);
      d.classList.remove('sending');
      d.append(el('div', 'm-fail', `Not sent. ${r?.error || ''} `, r?.final ? null : btn('link', 'Try again', () => { d.remove(); sendChat(item.text); })));
    }
    flush();
  });
}
const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 132)}px`; };
function submit() {
  const text = input.value;
  if (!text.trim()) return;
  needName('Friends will see this name in the chat.', () => { sendChat(text); input.value = ''; grow(); $('#emojiPop').hidden = true; input.focus(); });
}
$('#chatForm').addEventListener('submit', e => { e.preventDefault(); submit(); });
on('chat:say', text => needName('Friends will see this name in the chat.', () => sendChat(text))); // written somewhere else: while reels are on
// Enter sends, Shift+Enter adds a line (and nothing happens while an input method is composing).
input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
let typed = 0;
input.addEventListener('input', () => { grow(); if (input.value.trim() && Date.now() - typed > 1800) { typed = Date.now(); socket.emit('chat:typing'); } });
$('#chatSend').addEventListener('pointerdown', e => e.preventDefault()); // keep the phone's keyboard open

// ---------- typing ----------
const typers = new Map();
function drawTyping() {
  const now = Date.now();
  for (const [k, t] of typers) if (now - t.at > 3500) typers.delete(k);
  const names = [...typers.values()].map(t => t.name);
  $('#typing').textContent = !names.length ? '' : names.length === 1 ? `${names[0]} is typing…` : names.length === 2 ? `${names[0]} and ${names[1]} are typing…` : 'Several people are typing…';
  if (typers.size) setTimeout(drawTyping, 1000);
}
// Blocked just now: what they wrote disappears here.
on('blocked:change', () => { for (const d of [...box.querySelectorAll('.msg[data-pid]')]) if (isBlocked({ user: d.dataset.user, pid: d.dataset.pid })) d.remove(); drawEmpty(); });
socket.on('chat:typing', ({ pid, name }) => { if (pid !== S.myPid && !pidBlocked(pid)) { typers.set(pid, { name, at: Date.now() }); drawTyping(); } });
on('chat:message', ({ m }) => { if (typers.delete(m.pid)) drawTyping(); });

// ---------- replying ----------
function startReply(m) {
  replyTo = { id: m.id, name: m.name, text: m.text.slice(0, 80) };
  $('#replyName').textContent = m.name;
  $('#replyText').textContent = m.text;
  $('#replyBar').hidden = false;
  close_();
  input.focus();
}
function stopReply() { replyTo = null; $('#replyBar').hidden = true; }
$('#replyCancel').onclick = () => { stopReply(); input.focus(); };

// ---------- pinning a remark to the song ----------
// The button holds on to the second you pressed it, however long you take to type.
const pinnable = () => { const m = nowPlaying(); return m && !m.live && !m.hidden && m.duration > 0 ? m : null; };
function startPin() {
  const m = pinnable();
  if (!m) return;
  pinTo = { id: m.id, at: Math.round(position() * 10) / 10, key: keyOf(m), title: m.title };
  $('#pinAt').textContent = fmt(pinTo.at);
  $('#pinSong').textContent = m.title;
  $('#pinBar').hidden = false;
  $('#pinBtn').setAttribute('aria-pressed', 'true');
  input.focus();
}
function stopPin() { pinTo = null; $('#pinBar').hidden = true; $('#pinBtn').setAttribute('aria-pressed', 'false'); }
$('#pinBtn').onclick = () => (pinTo ? stopPin() : startPin());
$('#pinCancel').onclick = () => { stopPin(); input.focus(); };
const drawPin = () => { $('#pinBtn').hidden = !pinnable(); };
on('engine:change', drawPin);
on('render', drawPin);

// ---------- emoji ----------
const pop = $('#emojiPop');
const openPop = show => { pop.hidden = !show; $('#emojiBtn').setAttribute('aria-expanded', String(show)); };
pop.append(...EMOJI.map(e => btn('', e, () => { input.setRangeText(e, input.selectionStart, input.selectionEnd, 'end'); grow(); }, { aria: `Insert ${e}` })));
$('#emojiBtn').onclick = () => { openPop(pop.hidden); if (!pop.hidden) pop.firstChild.focus(); };
document.addEventListener('click', e => { if (!pop.hidden && !pop.contains(e.target) && !$('#emojiBtn').contains(e.target)) openPop(false); });
pop.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); openPop(false); $('#emojiBtn').focus(); } });

// ---------- the room ----------
on('room:entering', () => { box.replaceChildren(); waiting.clear(); outbox.length = 0; unread = 0; typers.clear(); drawUnread(); stopReply(); stopPin(); });
on('room:entered', r => { r.messages.forEach(m => add(m, true)); for (const m of early.splice(0)) if (m.id && !find(m.id)) add(m); drawEmpty(); bottom(true); });
const catchUp = r => { for (const m of r.messages) if (m.id && !find(m.id) && !(m.cid && waiting.has(m.cid)) && !m.system) add(m, true); flush(); bottom(); };
on('room:rejoined', catchUp);
on('room:synced', r => { catchUp(r); for (const id of r.unsaid || []) takeOut({ id }); });
on('render', () => {
  const ok = S.isCtl || S.room.settings.perms?.chat !== 'hosts' || (S.room.game?.status === 'round' && S.room.game.mode === 'type');
  input.disabled = !ok;
  input.placeholder = ok ? (S.room.game?.status === 'round' && S.room.game.mode === 'type' ? 'Type your guess' : 'Message') : 'Only hosts can chat here';
});

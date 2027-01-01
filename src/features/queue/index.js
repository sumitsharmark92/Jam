// Up next: votes, drag to reorder (finger or mouse), approvals, autoplay picks and what's been played.
// Sends: swap:open, files:pick. Listens: render, engine:change
import './queue.css';
import { $, btn, confirmDialog, el, icon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, can, gameRunning } from '../../core/state.js';
import { ask, reply } from '../../core/socket.js';
import { go } from '../../core/views.js';
import { cover } from '../../ui/art.js';
import { nameColor } from '../../ui/faces.js';
import { openMenu } from '../../ui/menu.js';
import { toast } from '../../ui/toast.js';
import { changed } from '../../utils/changed.js';
import { fmt } from '../../utils/format.js';
import { playsLocked } from '../../utils/media.js';
import { nowPlaying } from '../../engine/index.js';
import { addSongs, following, songMenu, stopFollowing } from '../songs/index.js';

const say = (event, payload, done) => ask(event, payload).then(r => { reply(r); if (r?.ok && done) done(r); });

/** Who added it, in the colour of their light. */
function by(q, who) {
  const u = S.room.users.find(x => x.pid === q.byPid) || { pid: q.byPid, name: q.by }, b = el('span', 'from', el('span', 'sr', 'added by '), who);
  b.style.setProperty('--fc', nameColor(u));
  return b;
}
function row(q, acts, { hit } = {}) {
  const mine = q.byPid && q.byPid === S.myPid, swap = q.want && (can('play') || mine);
  const who = q.auto || (mine && swap) ? '' : q.by ? (mine ? 'You' : q.by) : ''; // (on a phone there's no room for both)
  const li = el('li', 'song q', cover(q, { small: true }), el('span', 'what', el('b', null, q.title), el('span', 'sub', q.author ? el('span', null, q.author) : null, who ? by(q, who) : null, q.live ? el('span', 'tag live', 'Live') : q.duration ? el('span', 'num', fmt(q.duration)) : null, playsLocked(q) ? null : el('span', 'tag needs-screen', icon('eye'), 'Screen on'),
    swap ? btn('word', 'Swap', () => emit('swap:open', { song: q }), { aria: `Swap ${q.want.title} for another song` }) : null)), el('span', 'acts', ...acts));
  li.dataset.id = q.id;
  if (hit) li.insertBefore(btn('hit', '', hit.run, { aria: hit.aria }), li.lastChild);
  return li;
}

function queueRow(q, i, n) {
  const voted = q.voters.includes(S.myPid), mine = q.byPid === S.myPid;
  const vote = btn('vote', q.votes ? String(q.votes) : '', () => say('queue:vote', { id: q.id }), { icon: 'up', aria: `${voted ? 'Take back your vote for' : 'Vote for'} ${q.title}, ${q.votes} ${q.votes === 1 ? 'vote' : 'votes'}` });
  vote.setAttribute('aria-pressed', String(voted));
  const more = btn('icon', '', () => openMenu(more, [
    can('play') && !gameRunning() && { label: 'Play now', icon: 'play', run: () => say('queue:play', { id: q.id }) },
    can('play') && i > 0 && { label: 'Play next', icon: 'next', run: () => say('queue:pin', { id: q.id }) },
    can('reorder') && i > 0 && { label: 'Move up', icon: 'up', run: () => say('queue:move', { id: q.id, to: i - 1 }) },
    can('reorder') && i < n - 1 && { label: 'Move down', icon: 'down', run: () => say('queue:move', { id: q.id, to: i + 1 }) },
    { label: 'More about this song', icon: 'dots', run: () => songMenu(more, q) },
    (can('play') || mine) && { label: 'Remove', icon: 'trash', danger: true, run: () => say('queue:remove', { id: q.id }, () => toast(`Removed “${q.title}”`, { action: { label: 'Undo', run: () => addSongs(q) } })) },
  ], { label: `Options for ${q.title}` }), { icon: 'dots', aria: `Options for ${q.title}` });
  more.setAttribute('aria-haspopup', 'menu');
  const acts = [vote, more];
  if (can('reorder') && n > 1) { const h = el('span', 'icon handle', icon('grip')); h.setAttribute('aria-hidden', 'true'); acts.push(h); }
  return row(q, acts);
}

function draw() {
  const r = S.room;
  if (!r) return;
  const cur = nowPlaying()?.id;
  const queue = r.queue.filter(q => q.id !== cur), auto = r.auto.filter(q => q.id !== cur);
  $('#queueCount').textContent = $('#queueKey').textContent = queue.length || '';
  setText($('#queueSay'), queue.length ? `, ${queue.length} up next` : '');
  const rest = following();
  $('#follow').hidden = !rest;
  if (rest) $('#followText').textContent = rest === 1 ? 'One more song of your list follows' : `${rest} more songs of your list follow`;
  if (dragging) return;
  if (!changed('queue', [queue, auto, r.pending, r.history?.map(h => h.id), S.isCtl, S.myPid, gameRunning(), r.settings.perms, r.settings.turns, r.settings.repeat])) return;
  $('#queueTitle').textContent = r.settings.turns ? 'Next, taking turns' : r.settings.repeat === 'all' ? 'Next, on repeat' : 'Next';
  $('#queueList').replaceChildren(...queue.map((q, i) => queueRow(q, i, queue.length)));
  $('#queueEmpty').hidden = queue.length > 0 || following() > 0;
  $('#queueEmpty').textContent = r.settings.repeat === 'one' ? 'This song is on repeat.' : auto.length ? 'Nothing queued by people yet. Autoplay carries on below.' : 'Nothing queued. Add a song to keep the music going.';
  $('#pendingBox').hidden = !r.pending.length;
  $('#pendingList').replaceChildren(...r.pending.map(q => row(q, S.isCtl
    ? [btn('icon on', '', () => say('queue:approve', { id: q.id }), { icon: 'check', aria: `Approve ${q.title}` }), btn('icon', '', () => say('queue:approve', { id: q.id, reject: true }), { icon: 'x', aria: `Turn down ${q.title}` })]
    : q.byPid === S.myPid ? [btn('icon', '', () => say('queue:remove', { id: q.id }), { icon: 'x', aria: `Take back ${q.title}` })] : [])));
  $('#autoBox').hidden = !auto.length;
  $('#autoList').replaceChildren(...auto.map(q => row(q, [
    can('add') ? btn('icon', '', () => say('queue:keep', { id: q.id }, x => toast(`“${x.title}” is in the queue`)), { icon: 'plus', aria: `Keep ${q.title}` }) : null,
    can('play') ? btn('icon', '', () => say('queue:remove', { id: q.id }), { icon: 'x', aria: `Not this one: ${q.title}` }) : null,
  ])));
  const past = r.history || [];
  $('#historyBox').hidden = !past.length;
  $('#historyList').replaceChildren(...past.slice(0, 10).map(h => row(h, [can('add') ? btn('icon', '', () => addSongs(h), { icon: 'plus', aria: `Add ${h.title} again` }) : null])));
}
on('render', draw);
on('engine:change', draw);

// ---------- drag to reorder: works with a finger, a pen or a mouse ----------
let dragging = null;
$('#queueList').addEventListener('pointerdown', e => {
  const li = e.target.closest('.handle') && e.target.closest('li');
  if (!li) return;
  e.preventDefault();
  const list = [...$('#queueList').children], from = list.indexOf(li), h = li.offsetHeight;
  dragging = { li, list, from, to: from, y: e.clientY, h };
  li.classList.add('lift');
  li.setPointerCapture(e.pointerId);
  const move = ev => {
    const dy = ev.clientY - dragging.y;
    li.style.transform = `translateY(${dy}px)`;
    dragging.to = Math.max(0, Math.min(list.length - 1, from + Math.round(dy / h)));
    list.forEach((x, i) => { if (x !== li) { x.style.transition = 'transform .15s'; x.style.transform = i > from && i <= dragging.to ? `translateY(${-h}px)` : i < from && i >= dragging.to ? `translateY(${h}px)` : ''; } });
  };
  const end = () => {
    li.removeEventListener('pointermove', move);
    const { to } = dragging;
    list.forEach(x => { x.style.transition = ''; x.style.transform = ''; });
    li.classList.remove('lift');
    dragging = null;
    if (to !== from) {
      const items = S.room.queue, id = Number(li.dataset.id);
      if (items.some(q => q.id === id)) { $('#queueList').insertBefore(li, to > from ? list[to].nextSibling : list[to]); say('queue:move', { id, to }); }
    }
  };
  li.addEventListener('pointermove', move);
  li.addEventListener('pointerup', end, { once: true });
  li.addEventListener('pointercancel', end, { once: true });
});

$('#followStop').onclick = () => { stopFollowing(); toast('Only the songs in the queue are left'); };
$('#queueAdd').onclick = () => (S.offline ? emit('files:pick') : go('search'));
$('#queueFiles').onclick = () => { if (S.room.settings.public) return toast('Your own files can be played only in private rooms.'); emit('files:pick'); };
$('#queueMore').onclick = e => openMenu(e.currentTarget, [
  { label: 'Shuffle the queue', icon: 'shuffle', run: () => say('queue:shuffle', {}, () => toast('Queue shuffled')) },
  { label: S.room.settings.turns ? 'Stop taking turns' : 'Take turns, one song each', icon: 'room', run: () => say('room:settings', { turns: !S.room.settings.turns }) },
  { label: S.room.settings.autoplay ? 'Turn autoplay off' : 'Turn autoplay on', icon: 'repeat', run: () => say('room:settings', { autoplay: !S.room.settings.autoplay }) },
  S.room.queue.length ? { label: 'Clear the queue', icon: 'trash', danger: true, run: async () => { if (await confirmDialog({ title: 'Clear the queue?', text: `This removes ${S.room.queue.length} songs for everyone.`, yes: 'Clear queue', danger: true })) say('queue:clear', {}); } } : null,
], { label: 'Queue options' });

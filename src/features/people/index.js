// People: who's here, whether they're listening (even with the phone locked), and host tools.
// Sends: people:drawn. Listens: render, status:send
import './people.css';
import { $, btn, confirmDialog, el } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { ask, reply, socket } from '../../core/socket.js';
import { face } from '../../ui/faces.js';
import { openMenu } from '../../ui/menu.js';
import { changed } from '../../utils/changed.js';
import { friendItem } from '../friends/index.js';
import { airItem } from '../show/index.js';
import { friends } from '../friends/store.js';
import { isBlocked, safetyItems } from '../safety/index.js';

const STATUS = { listening: 'Listening', pocket: 'Listening in the background', stopped: 'Paused for themselves', muted: 'Sound off', remote: 'Using their phone as a remote', away: 'Away', offline: 'Reconnecting', missing: 'Doesn’t have this song', failed: 'Can’t play this song' };
const RANK = { owner: 0, host: 1, cohost: 2, member: 3 };
on('status:send', p => socket.emit('presence:status', p));

const say = (event, payload) => ask(event, payload).then(reply);
/** What you can do with somebody: be friends, give them a job, report them. */
export function personMenu(u) {
  const boss = S.role === 'owner' || S.role === 'host';
  if (!S.isCtl || u.role === 'owner') return [friendItem(u), ...safetyItems(u)];
  return [
    friendItem(u), airItem(u), '-',
    boss && u.id !== S.room.hostId && { label: 'Make host', icon: 'room', run: async () => { if (await confirmDialog({ title: `Make ${u.name} the host?`, text: 'They’ll control the music and the room’s settings.', yes: 'Make host' })) say('user:role', { id: u.id, role: 'host' }); } },
    boss && u.role === 'member' && { label: 'Make co-host', icon: 'plus', run: () => say('user:role', { id: u.id, role: 'cohost' }) },
    boss && u.role === 'cohost' && { label: 'Remove as co-host', icon: 'x', run: () => say('user:role', { id: u.id, role: 'member' }) },
    u.role === 'member' && { label: u.muted ? 'Let them chat again' : 'Mute in chat and voice', icon: 'mute', run: () => say('user:mute', { id: u.id }) },
    u.role === 'member' && { label: 'Remove from the room', icon: 'leave', danger: true, run: async () => { if (await confirmDialog({ title: `Remove ${u.name}?`, text: 'They can’t come back unless you allow it in Room settings.', yes: 'Remove', danger: true })) say('user:kick', { id: u.id }); } },
    ...safetyItems(u),
  ].filter(Boolean);
}
function draw() {
  const r = S.room;
  if (!r) return;
  const seen = new Set();
  const list = [...r.users].sort((a, b) => (b.id === r.hostId) - (a.id === r.hostId) || RANK[a.role] - RANK[b.role] || a.joined - b.joined).filter(u => !seen.has(u.pid) && seen.add(u.pid));
  $('#peopleCount').textContent = list.length;
  if (!changed('people', [list, r.media?.src, r.voice, r.show, r.sharerId, r.sharer, r.hostId, S.role, friends().map(f => f.pid), S.account?.blocked])) return;
  $('#peopleList').replaceChildren(...list.map(u => {
    const me = u.pid === S.myPid;
    const extra = [(u.id === r.sharerId || u.pid === r.sharer?.pid) && 'Sharing their screen', r.show?.air.includes(u.id) && 'On air', r.show?.asks.includes(u.id) && 'Wants to speak', r.voice.includes(u.id) && 'On voice', u.muted && 'Muted by the host'].filter(Boolean);
    const role = u.id === r.hostId ? 'Host' : { owner: 'Owner', cohost: 'Co-host' }[u.role];
    const does = isBlocked(u) ? 'Blocked by you' : extra.length ? extra.join(', ') : me && u.status === 'stopped' ? 'Paused for you' : u.status === 'missing' && r.media?.src === 'copy' ? 'Doesn’t have this film yet' : STATUS[u.status] || 'Here';
    const li = el('li', 'person', face(u, 40), el('span', 'grow', el('b', 'cut', me ? `${u.name} (you)` : u.name, u.user && u.user.toLowerCase() !== u.name.toLowerCase() ? el('span', 'uid', u.user) : null), el('span', 'cut', role ? `${role}, ${does[0].toLowerCase()}${does.slice(1)}` : does)));
    li.dataset.id = u.id;
    if (!me) { const b = btn('icon', '', () => openMenu(b, personMenu(u), { label: `Options for ${u.name}` }), { icon: 'dots', aria: `Options for ${u.name}` }); b.setAttribute('aria-haspopup', 'menu'); li.append(b); }
    if (me) li.append(btn('icon', '', () => emit('me:open'), { icon: 'edit', aria: 'Change your name or face' }));
    return li;
  }));
  emit('people:drawn');
}
on('render', draw);
on('friends:change', draw);
on('blocked:change', draw);
$('#peopleInvite').onclick = () => emit('invite:open');

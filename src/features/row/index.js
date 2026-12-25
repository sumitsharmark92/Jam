// The front row of the room: everybody who's here, in front of the stage. What they write stands over their heads, whoever
// talks gets the spotlight, and a tap on a friend shows what you can do with them.
// Listens: render, chat:message, react:seen, talking ({ from, ids }), hall:move, view:change, room:entered, room:left
import { $ } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, people, userById } from '../../core/state.js';
import { phone } from '../../core/views.js';
import { seats } from '../../ui/seats.js';
import { openMenu } from '../../ui/menu.js';
import { changed } from '../../utils/changed.js';
import { nextFrame } from '../../utils/frame.js';
import { isPlaying, local } from '../../engine/index.js';
import { pidBlocked } from '../safety/index.js';
import { personMenu } from '../people/index.js';
import { spotlight } from '../scene/index.js';

const box = $('#row');
const row = seats(box, {
  says: $('#says'), more: $('#rowMore'), most: () => (phone.matches ? 8 : 12),
  tap: (u, node) => (u.pid === S.myPid ? emit('me:open') : openMenu(node, personMenu(userById(u.id) || u), { label: `Options for ${u.name}`, title: u.name })),
});
$('#rowMore').onclick = () => emit('tab:show', 'people');

function draw() {
  if (!S.room || !box.clientWidth) return;
  const list = people().sort((a, b) => a.joined - b.joined);
  box.classList.toggle('quiet-hall', !isPlaying() || !!local.stopped);
  if (!changed('row', [list.map(u => [u.id, u.pid, u.name, u.face, u.status]), S.myPid, box.clientWidth, Math.round(box.clientHeight), phone.matches])) return;
  row.draw(list, S.myPid);
  light();
}
const soon = nextFrame(draw);
on('render', soon);
on('engine:change', soon);
on('view:change', soon);
new ResizeObserver(draw).observe(box);

// ---------- names, for a moment, when you come in ----------
let hide;
on('room:entered', () => { row.names(true); clearTimeout(hide); hide = setTimeout(() => row.names(false), 5000); });
on('room:left', () => { row.clear(); spotlight(null); });

// ---------- words, reactions ----------
on('chat:message', ({ m, history }) => { if (history || m.system || pidBlocked(m.pid)) return; row.over(m.pid, m.text.replace(/\s+/g, ' ')); row.hop(m.pid); });
on('react:seen', ({ pid, emoji, big }) => { row.hop(pid); if (!big) row.pop(pid, emoji); });

// ---------- whoever talks ----------
const speaking = new Map(); // where from (voice, show) -> socket ids
on('talking', ({ from, ids }) => { speaking.set(from, ids); light(); });
function light() {
  const pids = [...new Set([...speaking.values()].flat().map(id => userById(id)?.pid).filter(Boolean))], seat = row.talk(pids);
  spotlight(seat?.node || null, seat?.colour);
}

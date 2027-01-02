// Everybody who's here, each in a light of their own: you in the middle, your friends to both sides. What they write stands over
// their head, whoever talks keeps their light up, a tap on a friend shows what you can do with them, and an outline is a place for
// a friend: tap it to invite one. While you guess songs the lights are the score: they grow with everybody's points.
// Listens: render, engine:change, tick, chat:message, react:seen, talking ({ from, ids }), view:change, screen:placed, room:left
import { $ } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, gameRunning, people, userById, waiting } from '../../core/state.js';
import { phone } from '../../core/views.js';
import { capsules } from '../../ui/capsules.js';
import { openMenu } from '../../ui/menu.js';
import { changed } from '../../utils/changed.js';
import { nextFrame } from '../../utils/frame.js';
import { beat } from '../../engine/beat.js';
import { pidBlocked } from '../safety/index.js';
import { personMenu } from '../people/index.js';
import { panelVisible } from '../shell/index.js';

const box = $('#row'), room = $('#roomView');
/** The room is as wide as it's high, or wider: the people stand on the right, and each light is whole (see room.css). */
const wide = () => room.clientWidth >= room.clientHeight;

// ---------- the score of a game ----------
const game = () => (gameRunning() && S.room.game.status !== 'loading' ? S.room.game : null);
const pointsOf = p => game()?.scores?.find(s => s.pid === p.pid)?.points || 0;
/** As many as a thumb can tell apart: 47 px from one to the next. */
const most = () => Math.max(3, Math.min(box.clientWidth < 430 ? 7 : 12, Math.floor((box.clientWidth - 20) / 47)));
const row = capsules(box, {
  says: $('#says'), more: $('#rowMore'), most, spare: () => (S.offline || game() ? 0 : 5),
  whole: () => wide() || waiting() || room.matches('.video'),
  widest: () => (wide() && !room.matches('.video') ? (box.clientWidth - 24) / 5.64 : 140), // as large as on the first screen (room.css), also when only two are here
  rise: p => (game() ? pointsOf(p) / Math.max(10, ...game().scores.map(s => s.points)) : null),
  note: p => (game() ? String(pointsOf(p)) : ''),
  sign: p => (game()?.guessed.includes(p.pid) ? 'check' : game()?.answered?.includes(p.pid) ? 'x' : ''),
  tap: (u, node) => (u.pid === S.myPid ? emit('me:open') : openMenu(node, personMenu(userById(u.id) || u), { label: `Options for ${u.name}`, title: u.name })),
  invite: () => emit('invite:open'),
});
$('#rowMore').onclick = () => emit('tab:show', 'people');

const seen = new Set(); // round|pid of everybody who has answered
function draw() {
  if (!S.room || !box.clientWidth) return;
  const g = game(), all = people();
  // More players than fit: whoever is ahead stays in view.
  const list = (g && all.length > most() ? all.sort((a, b) => pointsOf(b) - pointsOf(a)) : all.sort((a, b) => a.joined - b.joined));
  row.move(beat());
  if (!g) seen.clear();
  for (const pid of g ? [...(g.answered || []), ...g.guessed] : []) if (!seen.has(`${g.round}|${pid}`)) { seen.add(`${g.round}|${pid}`); row.hop(pid); }
  if (!changed('row', [g && [g.round, g.status, g.scores, g.answered, g.guessed], waiting(), list.map(u => [u.id, u.pid, u.name, u.face, u.status]), S.myPid, box.clientWidth, box.clientHeight, wide(), room.matches('.video')])) return;
  row.draw(list, S.myPid);
}
const soon = nextFrame(draw);
for (const e of ['render', 'engine:change', 'view:change', 'screen:placed', 'hall:move']) on(e, soon);
new ResizeObserver(draw).observe(box);
on('room:left', () => row.clear());
on('tick', () => { if (S.room) box.clientWidth ? row.move(beat()) : row.rest(); }); // in step with the song: the same kick at the same moment for everybody

// ---------- words, reactions, voices ----------
on('chat:message', ({ m, history }) => { if (history || m.system || pidBlocked(m.pid)) return; if (!phone.matches || !panelVisible('chat')) row.over(m.pid, m.text.replace(/\s+/g, ' ')); row.hop(m.pid); });
on('react:seen', ({ pid, emoji, big }) => { row.hop(pid); if (!big) row.pop(pid, emoji); });
const speaking = new Map(); // where from (voice, show) -> socket ids
on('talking', ({ from, ids }) => { speaking.set(from, ids); row.talk([...new Set([...speaking.values()].flat().map(id => userById(id)?.pid).filter(Boolean))]); });

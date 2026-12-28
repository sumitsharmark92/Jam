// Everybody who's here, as bars of light in front of the cover. What they write stands over their bar, whoever talks rises
// and shines up, a tap on a friend shows what you can do with them, and an empty glass is a place for a friend: tap to invite.
// While you guess songs the bars are the score: they grow with everybody's points, and hop when somebody has answered.
// Listens: render, engine:change, tick, chat:message, react:seen, talking ({ from, ids }), view:change, room:left
import { $ } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, gameRunning, people, userById, waiting } from '../../core/state.js';
import { phone } from '../../core/views.js';
import { bars } from '../../ui/bars.js';
import { openMenu } from '../../ui/menu.js';
import { changed } from '../../utils/changed.js';
import { nextFrame } from '../../utils/frame.js';
import { isPlaying, local, needsTap, nowPlaying, position } from '../../engine/index.js';
import { pidBlocked } from '../safety/index.js';
import { personMenu } from '../people/index.js';

const box = $('#row');
// ---------- the score of a game ----------
const game = () => (gameRunning() && S.room.game.status !== 'loading' ? S.room.game : null);
const pointsOf = p => game()?.scores?.find(s => s.pid === p.pid)?.points || 0;
const most = () => (!phone.matches ? 12 : innerWidth < 380 ? 6 : 7);
const row = bars(box, {
  says: $('#says'), more: $('#rowMore'), most, spare: () => (S.offline || game() ? 0 : 5),
  share: h => (game() ? 1 - 32 / h : h < 330 && !waiting() ? 0.62 : 0.5), side: 20, // the clock of a party stands above them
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
  dance();
  if (!g) seen.clear();
  for (const pid of g ? [...(g.answered || []), ...g.guessed] : []) if (!seen.has(`${g.round}|${pid}`)) { seen.add(`${g.round}|${pid}`); row.hop(pid); }
  if (!changed('row', [g && [g.round, g.status, g.scores, g.answered, g.guessed], waiting(), list.map(u => [u.id, u.pid, u.name, u.face, u.status]), S.myPid, box.clientWidth, Math.round(box.clientHeight), phone.matches])) return;
  row.draw(list, S.myPid);
}
const soon = nextFrame(draw);
for (const e of ['render', 'engine:change', 'view:change']) on(e, soon);
new ResizeObserver(draw).observe(box);
on('room:left', () => row.clear());

// ---------- in step with the song: everybody's bars dance the same steps at the same moment ----------
function dance() {
  const m = nowPlaying(), bpm = m?.bpm >= 60 && m.bpm <= 200 ? (m.bpm > 150 ? m.bpm / 2 : m.bpm) : 0;
  row.move({ bpm, at: position(), going: !!m && isPlaying() && !local.stopped && !needsTap() });
}
on('tick', () => box.clientWidth && S.room && dance());

// ---------- words, reactions, voices ----------
on('chat:message', ({ m, history }) => { if (history || m.system || pidBlocked(m.pid)) return; row.over(m.pid, m.text.replace(/\s+/g, ' ')); row.hop(m.pid); });
on('react:seen', ({ pid, emoji, big }) => { row.hop(pid); if (!big) row.pop(pid, emoji); });
const speaking = new Map(); // where from (voice, show) -> socket ids
on('talking', ({ from, ids }) => { speaking.set(from, ids); row.talk([...new Set([...speaking.values()].flat().map(id => userById(id)?.pid).filter(Boolean))]); });

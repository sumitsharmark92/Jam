// Big screen: the room for a TV or a laptop at a party, readable from the sofa, with a code so that friends can add songs from there.
// Sends: hall:move. Listens: big:toggle, tick, render, engine:change, chat:message, react:seen, room:left
import './bigscreen.css';
import { $, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, people } from '../../core/state.js';
import { go } from '../../core/views.js';
import { cover } from '../../ui/art.js';
import { capsules } from '../../ui/capsules.js';
import { fitTitle } from '../../ui/fit.js';
import { covers } from '../../ui/over.js';
import { pidBlocked } from '../safety/index.js';
import { changed } from '../../utils/changed.js';
import { nowPlaying, position } from '../../engine/index.js';
import { beat } from '../../engine/beat.js';
import { inviteLink, qr } from '../invite/index.js';

const big = $('#big');
let open = false, lock = null, times = 0;
const wide = () => innerWidth > innerHeight;
// Nobody is "You" on a television: everybody stands in the light their friends know.
const row = capsules($('#bigFaces'), { says: $('#bigSays'), more: $('#bigFaces').appendChild(el('span', 'row-more')), most: () => (wide() ? 12 : 8), widest: () => Math.max(92, innerHeight * 0.17), whole: wide, side: 0 });
async function toggle(show = !open) {
  if (show === open || (show && !S.roomCode)) return;
  open = show;
  if (show) go('room');
  big.hidden = !show;
  document.body.classList.toggle('big-on', show);
  emit('hall:move');
  if (show) {
    times++;
    $('#bigQr').replaceChildren(qr(inviteLink({ guest: true })));
    setText($('#bigCode'), S.roomCode);
    draw();
    $('#bigClose').focus();
    document.documentElement.requestFullscreen?.().catch(() => {});
    try { lock = await navigator.wakeLock?.request('screen'); } catch { /* the display may sleep */ }
  } else {
    covers(big, false);
    row.clear();
    lock?.release().catch(() => {}); lock = null;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
}
function draw() {
  if (!open || !S.room) return;
  const m = nowPlaying(), size = [innerWidth, innerHeight, times];
  covers(big, m?.type !== 'youtube'); // (a YouTube video stays in its own player, in the room)
  setText($('#bigTitle'), m ? (m.hidden ? 'Guess the song' : m.title) : S.room.name);
  setText($('#bigBy'), m ? (m.hidden ? '' : m.author) : 'Scan the code and add the first song');
  if (changed('big-title', [$('#bigTitle').textContent, ...size])) fitTitle($('#bigTitle'));
  if (changed('big-faces', [people().map(u => [u.pid, u.face, u.name, u.status]), ...size])) row.draw(people().sort((a, b) => a.joined - b.joined), '');
  const next = [...S.room.queue, ...S.room.auto].filter(q => q.id !== m?.id).slice(0, 2);
  if (changed('big-next', next.map(q => q.id))) $('#bigNext').replaceChildren(...next.map((q, i) => el('li', null, cover(q), el('span', 'grow', el('b', 'cut', q.title), el('small', 'cut', i ? 'After that' : 'Next')))));
}
on('big:toggle', () => toggle());
on('render', draw);
on('engine:change', draw);
window.addEventListener('resize', () => draw());
on('tick', () => {
  if (!open || !S.room) return;
  const m = nowPlaying();
  row.move(beat());
  $('#bigLine').style.setProperty('--p', m?.duration ? Math.min(1, position() / m.duration).toFixed(4) : m?.live ? 1 : 0);
});
on('chat:message', ({ m, history }) => { if (!open || m.system || history || pidBlocked(m.pid)) return; row.over(m.pid, `${m.name}: ${m.text}`, 7000); row.hop(m.pid); });
on('react:seen', ({ pid, emoji, big: moves }) => { if (!open) return; row.hop(pid); if (!moves) row.pop(pid, emoji); });
on('room:left', () => toggle(false));
$('#bigClose').onclick = () => toggle(false);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && open) toggle(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) toggle(false); });

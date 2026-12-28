// Big screen: a party display for a TV or laptop, with a QR code so friends can add songs from the sofa.
// Sends: hall:move. Listens: big:toggle, tick, render, engine:change, chat:message, react:seen, room:left
import './bigscreen.css';
import { $, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, people } from '../../core/state.js';
import { go } from '../../core/views.js';
import { cover } from '../../ui/art.js';
import { bars } from '../../ui/bars.js';
import { pidBlocked } from '../safety/index.js';
import { changed } from '../../utils/changed.js';
import { isPlaying, nowPlaying, position } from '../../engine/index.js';
import { inviteLink, qr } from '../invite/index.js';

const big = $('#big');
let open = false, lock = null;
const row = bars($('#bigFaces'), { says: $('#bigSays'), most: () => 14, widest: () => Math.max(92, innerHeight * 0.12) });
async function toggle(show = !open) {
  if (show === open || (show && !S.roomCode)) return;
  open = show;
  if (show) go('room');
  big.hidden = !show;
  document.body.classList.toggle('big-on', show);
  emit('hall:move');
  if (show) {
    $('#bigQr').replaceChildren(qr(inviteLink({ guest: true })));
    setText($('#bigCode'), S.roomCode);
    draw();
    $('#bigClose').focus();
    document.documentElement.requestFullscreen?.().catch(() => {});
    try { lock = await navigator.wakeLock?.request('screen'); } catch { /* the display may sleep */ }
  } else {
    lock?.release().catch(() => {}); lock = null;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
}
function draw() {
  if (!open || !S.room) return;
  const m = nowPlaying();
  setText($('#bigTitle'), m ? m.title : S.room.name);
  setText($('#bigBy'), m ? m.author : 'Scan the code and add the first song');
  if (changed('big-faces', [people().map(u => [u.pid, u.face, u.name, u.status]), innerWidth, innerHeight, open])) row.draw(people().sort((a, b) => a.joined - b.joined));
  const next = [...S.room.queue, ...S.room.auto].filter(q => q.id !== m?.id).slice(0, 2);
  if (changed('big-next', next.map(q => q.id))) $('#bigNext').replaceChildren(...next.map((q, i) => el('div', null, cover(q), el('span', 'cut', q.title, ' ', el('small', null, i ? 'after that' : 'next')))));
}
on('big:toggle', () => toggle());
on('render', draw);
on('engine:change', draw);
on('tick', () => { if (open && S.room) { const m = nowPlaying(), b = m?.bpm; row.move({ bpm: b >= 60 && b <= 200 ? (b > 150 ? b / 2 : b) : 0, at: position(), going: !!m && isPlaying() }); $('#bigLine').style.setProperty('--p', m?.duration ? Math.min(1, position() / m.duration).toFixed(4) : m?.live ? 1 : 0); } });
on('chat:message', ({ m, history }) => { if (!open || m.system || history || pidBlocked(m.pid)) return; row.over(m.pid, `${m.name}: ${m.text}`, 7000); row.hop(m.pid); });
on('react:seen', ({ pid, emoji, big: moves }) => { if (!open) return; row.hop(pid); if (!moves) row.pop(pid, emoji); });
on('room:left', () => toggle(false));
$('#bigClose').onclick = () => toggle(false);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && open) toggle(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) toggle(false); });

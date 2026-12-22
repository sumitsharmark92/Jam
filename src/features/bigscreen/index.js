// Big screen: a party display for a TV or laptop, with a QR code so friends can add songs from the sofa.
// Listens: big:toggle, tick, render, engine:change, chat:message, room:left
import './bigscreen.css';
import { $, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, people } from '../../core/state.js';
import { go } from '../../core/views.js';
import { paintCover, cover } from '../../ui/art.js';
import { face, nameColor } from '../../ui/faces.js';
import { changed } from '../../utils/changed.js';
import { nowPlaying, position } from '../../engine/index.js';
import { inviteLink, qr } from '../invite/index.js';

const big = $('#big');
let open = false, lock = null;
async function toggle(show = !open) {
  if (show === open || (show && !S.roomCode)) return;
  open = show;
  if (show) go('room');
  big.hidden = !show;
  document.body.classList.toggle('big-on', show);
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
  paintCover($('#bigCover'), m || { title: S.room.name }, { big: true, lazy: false });
  setText($('#bigTitle'), m ? m.title : S.room.name);
  setText($('#bigBy'), m ? m.author : 'Scan the code and add the first song');
  if (changed('big-faces', people().map(u => [u.pid, u.face, u.photo]))) $('#bigFaces').replaceChildren(...people().slice(0, 9).map(u => face(u, 48)));
  const next = [...S.room.queue, ...S.room.auto].filter(q => q.id !== m?.id).slice(0, 2);
  if (changed('big-next', next.map(q => q.id))) $('#bigNext').replaceChildren(...next.map((q, i) => el('div', null, cover(q), el('span', 'cut', q.title, ' ', el('small', null, i ? 'after that' : 'next')))));
}
on('big:toggle', () => toggle());
on('render', draw);
on('engine:change', draw);
on('tick', () => { if (open) { const m = nowPlaying(); $('#bigLine').style.setProperty('--p', m?.duration ? Math.min(1, position() / m.duration).toFixed(4) : m?.live ? 1 : 0); } });
on('chat:message', ({ m, history }) => {
  if (m.system || history) return;
  const who = el('b', null, `${m.name} `);
  who.style.color = nameColor(m);
  $('#bigChat').append(el('p', null, who, m.text));
  while ($('#bigChat').children.length > 4) $('#bigChat').firstChild.remove();
});
on('room:left', () => toggle(false));
$('#bigClose').onclick = () => toggle(false);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && open) toggle(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) toggle(false); });

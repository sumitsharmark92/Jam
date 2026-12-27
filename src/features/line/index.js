// The line under the song: time, seeking, and the spot where a friend stopped who paused just for themselves.
// Listens: render, tick, engine:change
import './line.css';
import { $, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, can, gameRunning, people } from '../../core/state.js';
import { reply, socket } from '../../core/socket.js';
import { face } from '../../ui/faces.js';
import { changed } from '../../utils/changed.js';
import { fmt } from '../../utils/format.js';
import { isPlaying, jump, local, needsTap, nowPlaying, position, seekTo, syncInfo } from '../../engine/index.js';

const line = $('#line'), seek = $('#seek');
let dragging = false;

function drawLate(dur) {
  const late = dur ? people().filter(u => u.status === 'stopped' && u.stopped != null).slice(0, 6) : [];
  if (!changed('late', [late.map(u => [u.pid, u.face, u.stopped]), dur])) return;
  $('#lineFaces').replaceChildren(el('i', 'knob'), ...late.map(u => { const l = el('span', 'late', face(u, 22)); l.style.setProperty('--at', Math.min(1, u.stopped / dur)); return l; }));
}

function draw() {
  if (!S.room) return;
  const m = nowPlaying(), live = !!m?.live, hide = !!m?.hidden;
  const dur = m?.duration || 0, pos = position();
  const at = live ? 1 : dur && !hide ? Math.min(1, pos / dur) : 0;
  line.classList.toggle('live', live);
  line.classList.toggle('still', !isPlaying() || !!local.stopped);
  line.hidden = !m || hide || gameRunning();
  if (line.hidden) return;
  if (!dragging) {
    // Smooth while playing; jumps (a seek, a new song) land at once.
    const before = Number(line.style.getPropertyValue('--p')) || 0;
    line.classList.toggle('smooth', isPlaying() && at >= before && (at - before) * dur < 1.5);
    line.style.setProperty('--p', at.toFixed(5));
    drawLate(dur);
    seek.value = Math.round(at * 1000);
    setText($('#timeNow'), live ? 'Live' : fmt(Math.min(pos, dur || pos)));
  }
  setText($('#timeEnd'), live ? '' : dur ? fmt(dur) : '');
  seek.disabled = !can('play') || live || !dur || gameRunning();
  seek.setAttribute('aria-valuetext', `${fmt(pos)} of ${fmt(dur)}`);
  drawSync(m);
}
function drawSync(m) {
  const i = syncInfo(), off = Math.abs(i.drift);
  const [state, text] = !socket.connected ? ['off', 'Reconnecting'] : needsTap() ? ['rest', 'Tap play to listen'] : local.stopped ? ['rest', 'Paused for you'] : local.remote ? ['rest', 'Remote'] : !m || !isPlaying() ? ['rest', 'Paused']
    : m.live ? ['good', 'Live together'] : i.waiting ? ['wait', 'Loading'] : off < 120 ? ['good', 'In sync'] : ['wait', 'Catching up'];
  $('#syncBtn').dataset.state = state;
  setText($('#syncText'), text);
  $('#syncBtn').title = state === 'good' && !m?.live ? `Within ${Math.max(1, off)} ms of the room` : '';
}
on('render', draw);
on('tick', draw);
on('engine:change', draw);
$('#syncBtn').onclick = () => emit('listening:open');

seek.addEventListener('input', () => {
  const m = nowPlaying();
  if (!m?.duration) return;
  dragging = true;
  line.classList.add('drag');
  line.classList.remove('smooth');
  const at = seek.value / 1000;
  line.style.setProperty('--p', at);
  setText($('#timeNow'), fmt(at * m.duration));
});
seek.addEventListener('change', () => {
  const m = nowPlaying();
  dragging = false;
  line.classList.remove('drag');
  if (m?.duration) seekTo((seek.value / 1000) * m.duration).then(reply);
});
seek.addEventListener('keydown', e => {
  const by = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 30, PageDown: -30 }[e.key];
  if (by) { e.preventDefault(); jump(by); }
});

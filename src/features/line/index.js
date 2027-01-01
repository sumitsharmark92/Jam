// The line under the song: how far it is, moving along it, and the spot where a friend stopped who paused just for themselves.
// Under it, in the middle, stands what's wrong with the sound here. In step with the room, a phone says nothing.
// Listens: render, tick, engine:change
import './line.css';
import { $, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, can, gameRunning, people } from '../../core/state.js';
import { reply, socket } from '../../core/socket.js';
import { face } from '../../ui/faces.js';
import { changed } from '../../utils/changed.js';
import { fmt } from '../../utils/format.js';
import { amOut, isPlaying, jump, local, nowPlaying, position, seekTo, syncInfo } from '../../engine/index.js';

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
  drawSync();
}

// ---------- how the sound here is doing ----------
let said = ''; // a word that stays for a moment
/** One word in the middle of the line, and then it's gone. */
export function flash(word, ms) { said = word; drawSync(); setTimeout(() => { if (said === word) { said = ''; drawSync(); } }, ms); }
function drawSync() {
  setText($('#syncText'), said || (!socket.connected ? 'Reconnecting' : amOut() || local.remote ? '' : !isPlaying() ? 'Paused' : syncInfo().waiting ? 'Loading' : ''));
  $('#syncText').classList.toggle('said', !!said);
}
on('render', draw);
on('tick', draw);
on('engine:change', draw);

// ---------- moving along it ----------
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

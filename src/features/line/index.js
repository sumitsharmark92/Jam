// The line under the song: how far it is, moving along it, and the spot where a friend stopped who paused just for themselves.
// Under it, in the middle, stands what's wrong with the sound here. In step with the room, a phone says nothing.
// Listens: render, tick, engine:change
import './line.css';
import { $, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, can, gameRunning, people } from '../../core/state.js';
import { reply, socket } from '../../core/socket.js';
import { calm } from '../../ui/effects.js';
import { face } from '../../ui/faces.js';
import { changed } from '../../utils/changed.js';
import { fmt } from '../../utils/format.js';
import { amOut, isPlaying, jump, local, nowPlaying, position, seekTo, syncInfo } from '../../engine/index.js';

const line = $('#line'), seek = $('#seek'), track = $('.line-track', line), knob = el('i', 'knob');
let dragging = false;

/** While a song plays, the browser moves the line by itself, in one go from the song's start to its end. Moving it a little on every
 *  look would wake the whole page each time (see "At rest" in ARCHITECTURE.md). It's set anew only when the song is somewhere else. */
let way = null;
function glide(pos, dur) {
  const from = performance.now() - pos * 1000, w = track.clientWidth;
  if (!w) { if (way) stand(0); return; } // nobody can see it
  if (way?.dur === dur && way.w === w && Math.abs(way.from - from) < 80) return;
  stand(pos / dur);
  const o = { duration: dur * 1000, fill: 'both' };
  way = { from, dur, w, moves: [track.firstChild.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], o), knob.animate([{ transform: 'none' }, { transform: `translateX(${w - 14}px)` }], o)] };
  for (const a of way.moves) a.startTime = from;
}
function stand(at) {
  way?.moves.forEach(a => a.cancel()); way = null;
  line.style.setProperty('--p', at.toFixed(5));
}

function drawLate(dur) {
  const late = dur ? people().filter(u => u.status === 'stopped' && u.stopped != null).slice(0, 6) : [];
  if (!changed('late', [late.map(u => [u.pid, u.face, u.stopped]), dur])) return;
  $('#lineFaces').replaceChildren(knob, ...late.map(u => { const l = el('span', 'late', face(u, 22)); l.style.setProperty('--at', Math.min(1, u.stopped / dur)); return l; }));
}

function draw() {
  if (!S.room) return;
  const m = nowPlaying(), live = !!m?.live, hide = !!m?.hidden;
  const dur = m?.duration || 0, pos = position();
  const at = live ? 1 : dur && !hide ? Math.min(1, pos / dur) : 0;
  line.classList.toggle('live', live);
  line.hidden = !m || hide || gameRunning();
  if (line.hidden) { if (way) stand(0); return; }
  if (!dragging) {
    const now = live ? 'Live' : fmt(Math.min(pos, dur || pos));
    if (isPlaying() && dur && !live && !calm()) glide(pos, dur); else stand(at);
    drawLate(dur);
    if ($('#timeNow').textContent !== now || !isPlaying() || document.activeElement === seek) seek.value = Math.round(at * 1000);
    setText($('#timeNow'), now);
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
  const at = seek.value / 1000;
  stand(at);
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

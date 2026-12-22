// Pins on the line: reactions and remarks sit at the second they were sent, and come back when the song gets there again.
// Sends: nothing. Listens: render, engine:change, tick, chat:message, room:left
import './pins.css';
import { $, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, gameRunning } from '../../core/state.js';
import { socket } from '../../core/socket.js';
import { face } from '../../ui/faces.js';
import { floatReaction } from '../../ui/effects.js';
import { keyOf } from '../../utils/media.js';
import { isPlaying, local, nowPlaying, position } from '../../engine/index.js';

let key = '', list = [], drawn = '', before = 0, spots = [];
const box = $('#linePins');

/** The song on this device right now, if it's one that can hold pins. */
const song = () => { const m = nowPlaying(); return m && !m.live && !m.hidden && m.duration > 0 && !gameRunning() ? m : null; };

function take() {
  const m = song(), k = m ? keyOf(m) : '', sent = S.room?.pins;
  if (k === key && sent?.list === take.last) return;
  // The server's list belongs to its song. This device may already be one song ahead.
  if (k !== key || sent?.key === k) list = sent?.key === k ? sent.list.map(p => ({ ...p })) : [];
  key = k; take.last = sent?.list; before = position();
  draw();
}

/** Pins that would overlap share a place: the most common reaction, larger when there are more of them. */
function draw() {
  const m = song(), width = box.clientWidth;
  if (!m || !list.length || !width) { box.replaceChildren(); spots = []; drawn = ''; return; }
  const n = Math.max(6, Math.floor(width / 24)), places = new Map();
  for (const p of list) { const i = Math.min(n - 1, Math.floor((p.t / m.duration) * n)); if (!places.has(i)) places.set(i, []); places.get(i).push(p); }
  const sig = JSON.stringify([key, n, [...places].map(([i, ps]) => [i, ps.length, ps.reduce((s, p) => s + (p.n || 1), 0)])]);
  if (sig === drawn) return;
  drawn = sig;
  spots = [...places].map(([, ps]) => {
    const count = {}; let total = 0;
    for (const p of ps) if (p.e) { count[p.e] = (count[p.e] || 0) + p.n; total += p.n; }
    const said = ps.find(p => p.id), top = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0];
    const s = el('span', `pin${said ? ' said' : ''}`, el('b', null, said ? face({ ...said, photo: said.photo || '' }, 18) : top));
    const t = ps.reduce((sum, p) => sum + p.t, 0) / ps.length;
    s.style.setProperty('--at', (t / m.duration).toFixed(4));
    s.style.setProperty('--size', Math.min(1.45, 1 + Math.log2(Math.max(1, total)) * 0.12).toFixed(2));
    return { s, from: Math.min(...ps.map(p => p.t)), to: Math.max(...ps.map(p => p.t)) };
  });
  box.replaceChildren(...spots.map(x => x.s));
}

// ---------- when the song reaches them ----------
let remarkTimer;
function say(p) {
  setText($('#remarkText'), `${p.pid === S.myPid ? 'You' : p.name}: ${p.text}`);
  $('#remark').hidden = false;
  clearTimeout(remarkTimer);
  remarkTimer = setTimeout(quiet, 5000);
}
const quiet = () => { clearTimeout(remarkTimer); $('#remark').hidden = true; };
function pass() {
  const m = song(), now = position(), was = before;
  before = now;
  for (const x of spots) x.s.classList.toggle('past', now >= x.from);
  if (!m || !isPlaying() || local.stopped || now <= was || now - was > 2) return;
  const here = list.filter(p => p.t > was && p.t <= now && Date.now() - (p.born || 0) > 4000); // a new one has only just been seen
  for (const x of spots) if (x.from > was && x.from <= now) x.s.firstChild.animate?.([{ transform: 'none' }, { transform: 'translateY(-3px) scale(1.7)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  let floats = 0;
  for (const p of here) {
    if (p.id) { say(p); continue; }
    for (let i = 0; i < Math.min(3, p.n) && floats < 6; i++, floats++) for (const layer of [$('#floats'), $('#bigFloats')]) if (layer?.offsetParent) setTimeout(() => floatReaction(layer, p.e, p.by || ''), i * 140);
  }
}

// ---------- news ----------
socket.on('react', ({ emoji, name, id, at }) => {
  if (at == null || id !== S.room?.media?.id || !song() || keyOf(song()) !== key) return;
  const same = list.find(p => p.e === emoji && Math.round(p.t) === Math.round(at));
  if (same) { same.n++; same.born = Date.now(); } else list.push({ t: at, e: emoji, n: 1, by: name, born: Date.now() });
  draw();
});
on('chat:message', ({ m, history }) => {
  if (history || !m.pin || m.pin.key !== key || list.some(p => p.id === m.id)) return;
  list.push({ t: m.pin.t, id: m.id, text: m.text.replace(/\s+/g, ' '), name: m.name, pid: m.pid, face: m.face, photo: m.photo, born: Date.now() });
  draw();
});
socket.on('chat:removed', ({ id }) => { if (list.some(p => p.id === id)) { list = list.filter(p => p.id !== id); draw(); quiet(); } });

on('render', take);
on('engine:change', () => { take(); quiet(); });
on('tick', pass);
on('room:left', () => { key = ''; list = []; drawn = ''; box.replaceChildren(); quiet(); });
new ResizeObserver(() => draw()).observe(box);

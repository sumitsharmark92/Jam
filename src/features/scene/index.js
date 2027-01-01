// The light behind a room: the song's sleeve, far out of focus, over the whole window, and what flies through the air when somebody
// reacts. All of it lies behind the people and the words, and the browser only has to move it, so it's the same on every phone.
// Listens: view:change, screen:placed, render, engine:change, room:left, hall:move
import './scene.css';
import { $, el } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, gameRunning, people } from '../../core/state.js';
import { roomShown } from '../../core/views.js';
import { calm } from '../../ui/effects.js';
import { colourOf } from '../../ui/faces.js';
import { copyOf, glowKey, glowOf, hanger, soften } from '../../ui/glow.js';
import { nextFrame } from '../../utils/frame.js';
import { nowPlaying } from '../../engine/index.js';
import { toBeat } from '../../engine/beat.js';

const scene = $('#scene'), body = document.body, room = $('#roomView'), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** What this light belongs to right now: the room, the television or the dance floor. */
const hall = () => (body.classList.contains('reels-on') ? null : body.classList.contains('floor-on') ? $('#floorScene') : body.classList.contains('big-on') && !body.classList.contains('watching') ? $('#bigHall') : S.roomCode && roomShown() ? $('#hall') : null);

// ---------- the light ----------
let shining = '';
function shine(key, light) {
  if (key === shining) return;
  shining = key;
  const next = el('div', `wash${light ? '' : ' own'}`, light ? copyOf(light.wash) : null), old = [...scene.querySelectorAll('.wash')];
  if (light) next.style.setProperty('--lit', light.lit.toFixed(2));
  scene.prepend(...old, next);
  if (calm() || document.hidden || !old.length) { next.classList.add('on'); old.forEach(o => o.remove()); return; }
  void next.offsetWidth; next.classList.add('on');
  setTimeout(() => old.forEach(o => o.remove()), 250);
}
/** Where the people stand, and so where the words begin: they stand on a darker ground. */
function fit() {
  const box = hall();
  scene.hidden = !box;
  if (!box) return;
  const home = box.closest('.tv, .floor') || body;
  if (scene.parentElement !== home) home.prepend(scene);
  scene.classList.toggle('broad', box.id === 'hall' ? room.clientWidth >= room.clientHeight : box.id === 'bigHall' && innerWidth > innerHeight);
  scene.style.setProperty('--floor', `${Math.round(box.getBoundingClientRect().bottom)}px`);
}

// ---------- the whole sleeve, for whoever taps the small one ----------
const wall = hanger($('#stageCover'));
/** Lets a finger pull in the next song's sleeve. Gives { to(0…1), back() }, or null when there's nothing to pull. */
export const peel = item => (item && hall()?.id === 'hall' ? wall.peel(item) : null);

async function light() {
  const box = hall();
  if (!box || !S.room) return;
  const m = nowPlaying(), song = m && !m.hidden && !(gameRunning() && S.room.game.status !== 'reveal') ? m : null;
  wall.show($('#stageCover').hidden ? null : song);
  if (!song || S.room.theme !== 'auto') return shine('own'); // the room's own colour, or the first screen's
  const g = await glowOf(song);
  if (hall() && nowPlaying()?.id === song.id && S.room?.theme === 'auto') shine(glowKey(song), g);
}

/** A film or somebody's screen lights the room with whatever is on it. */
let film = 0;
function follow() {
  const v = body.classList.contains('screening') ? $('.screen video') : nowPlaying()?.type === 'video' ? $('#fileVideo') : null, to = [...scene.querySelectorAll('.wash.on canvas')].at(-1);
  if (!hall() || document.hidden || !v || !to) { clearInterval(film); film = 0; return; }
  if (v.readyState < 2 || v.paused || !v.videoWidth) return;
  try { const x = to.getContext('2d'); x.globalAlpha = 0.35; x.drawImage(soften({ width: v.videoWidth, height: v.videoHeight, el: v }, 24, 48, 4), 0, 0); } catch { /* not readable: the light stays */ }
}
const watchFilm = () => { if (!film && (body.classList.contains('screening') || nowPlaying()?.type === 'video')) film = setInterval(follow, 500); };

// ---------- effects: one tap, and everybody's room does it, on the next beat ----------
const fxCanvas = el('canvas', 'scene-fx'), fx = fxCanvas.getContext('2d');
let W = 0, H = 0, ground = 0, bits = [], raf = 0, last = 0;
const acts = {}, coming = new Set(); // name -> how strong it is after so many seconds, or null when it's over
const sprite = (stops, r = 32) => { const c = document.createElement('canvas'); c.width = c.height = r * 2; const x = c.getContext('2d'), g = x.createRadialGradient(r, r, 0, r, r, r); stops.forEach(([k, v]) => g.addColorStop(k, v)); x.fillStyle = g; x.fillRect(0, 0, r * 2, r * 2); return c; };
let art = null;
const pictures = () => (art ||= {
  lamp: sprite([[0, '#fff'], [0.07, '#fff'], [0.13, 'rgb(244 241 234 / .6)'], [0.3, 'rgb(244 231 207 / .16)'], [1, 'rgb(244 231 207 / 0)']]),
  flame: [sprite([[0, 'rgb(255 236 170 / .95)'], [0.3, 'rgb(255 176 60 / .6)'], [1, 'rgb(255 90 10 / 0)']]), sprite([[0, 'rgb(255 170 60 / .8)'], [0.4, 'rgb(255 96 20 / .42)'], [1, 'rgb(220 30 0 / 0)']]), sprite([[0, 'rgb(255 110 40 / .5)'], [1, 'rgb(190 20 0 / 0)']])],
  heart: (() => { const c = document.createElement('canvas'); c.width = c.height = 96; const x = c.getContext('2d'); x.shadowColor = '#e23b3b'; x.shadowBlur = 18; x.fillStyle = '#ff5757'; x.beginPath(); x.moveTo(48, 74); x.bezierCurveTo(4, 44, 22, 14, 48, 34); x.bezierCurveTo(74, 14, 92, 44, 48, 74); x.fill(); return c; })(),
});
const rnd = (a, b) => a + Math.random() * (b - a);
/** Confetti is in the colours of whoever is here. */
const colours = () => [...new Set(people().map(colourOf)), '#f3e7cf', '#f4f1ea'];
const EFFECTS = {
  fire() {
    acts.fire = s => (s > 2.4 ? null : 1);
    for (let i = 0, n = clamp(W / 3, 110, 260); i < n; i++) bits.push({ kind: 'flame', wait: rnd(0, 1.25), x: rnd(-0.02, 1.02) * W, y: ground + rnd(-6, 26), vy: -rnd(150, 420), life: rnd(0.55, 1.05), age: 0, r: rnd(26, 74), a: rnd(0, 6.3), pic: Math.floor(rnd(0, 3)) });
    for (let i = 0; i < 46; i++) bits.push({ kind: 'spark', wait: rnd(0.1, 1.4), x: Math.random() * W, y: ground, vy: -rnd(260, 620), life: rnd(0.8, 1.5), age: 0, r: rnd(1.2, 2.6), a: rnd(0, 6.3) });
  },
  paper() {
    const c = colours(), n = Math.min(260, Math.round(W / 3)) + 30;
    if (bits.length < 600) for (let i = 0; i < n; i++) bits.push({ kind: 'paper', x: Math.random() * W, y: -20 - Math.random() * H * 0.35, vy: rnd(110, 260), a: rnd(0, 6.3), s: rnd(2, 7), w: rnd(5, 10), h: rnd(8, 15), c: c[i % c.length], r: rnd(0, 6.3) });
  },
  phones() {
    acts.dim = s => (s > 6 ? null : Math.min(1, s / 0.8) * (s > 5 ? 6 - s : 1));
    bits = bits.filter(b => b.kind !== 'lamp');
    for (let i = 0, n = clamp(W / 5, 60, 190); i < n; i++) { const d = Math.random() ** 0.8; bits.push({ kind: 'lamp', x: Math.random() * W, y: ground * (0.36 + 0.6 * d), r: 10 + d * 21, o: Math.random(), a: rnd(0, 6.3), f: rnd(0.8, 1.8) }); }
  },
  love() { for (let i = 0; i < 12; i++) bits.push({ kind: 'heart', wait: rnd(0, 0.5), x: rnd(0.04, 0.96) * W, y: ground, vy: -rnd(150, 330), life: rnd(1.1, 1.9), age: 0, r: rnd(11, 26), a: rnd(0, 6.3) }); flash('226 59 59', 1.5); },
};
let flashOf = '244 241 234';
function flash(rgb, secs) { flashOf = rgb; acts.flash = s => (s > secs ? null : s < 0.12 ? s / 0.12 : (1 - (s - 0.12) / (secs - 0.12)) ** 1.6); }
/** 'fire', 'paper', 'phones' or 'love'. Does nothing for people who asked for less motion. */
export function effect(what) {
  if (calm() || !hall() || document.hidden || !EFFECTS[what]) return;
  coming.add(what);
  setTimeout(() => { coming.delete(what); begin(what); }, toBeat());
}
function begin(what) {
  const box = hall();
  if (!box || document.hidden) return;
  if (fxCanvas.parentElement !== scene) scene.append(fxCanvas);
  const w = innerWidth, h = innerHeight;
  if (W !== w || H !== h) { W = fxCanvas.width = w; H = fxCanvas.height = h; }
  ground = Math.min(h, box.getBoundingClientRect().bottom);
  EFFECTS[what]();
  for (const k of Object.keys(acts)) if (!acts[k].from) { const f = acts[k], from = performance.now(); acts[k] = Object.assign(now => f((now - from) / 1000), { from }); }
  if (!raf) { last = performance.now(); raf = requestAnimationFrame(paint); }
}
const level = (k, now) => { const v = acts[k]?.(now); if (v == null) { delete acts[k]; return 0; } return v; };
function paint(now) {
  raf = 0;
  const dt = Math.min(0.05, (now - last) / 1000), p = pictures(), dim = level('dim', now), lit = level('flash', now);
  last = now;
  level('fire', now);
  fx.clearRect(0, 0, W, H);
  if (dim) { fx.fillStyle = `rgb(7 6 11 / ${(dim * 0.5).toFixed(2)})`; fx.fillRect(0, 0, W, H); }
  if (lit) { const g = fx.createRadialGradient(W / 2, ground, 0, W / 2, ground, Math.max(W, ground)); g.addColorStop(0, `rgb(${flashOf} / ${(lit * 0.75).toFixed(2)})`); g.addColorStop(1, `rgb(${flashOf} / 0)`); fx.fillStyle = g; fx.fillRect(0, 0, W, H); }
  for (const b of bits) {
    if (b.wait > 0) { b.wait -= dt; continue; }
    if (b.kind === 'paper') {
      b.y += b.vy * dt; b.a += b.s * dt; b.x += Math.sin(b.a * 0.8) * 26 * dt; b.r += 2.4 * dt;
      fx.save(); fx.translate(b.x, b.y); fx.rotate(b.r); fx.scale(1, Math.cos(b.a)); fx.globalAlpha = clamp((H - 20 - b.y) / 90, 0, 1); fx.fillStyle = b.c; fx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); fx.restore();
      continue;
    }
    if (b.kind === 'lamp') {
      const o = clamp(dim * 1.9 - b.o, 0, 1), t = now / 1000;
      if (!o) continue;
      fx.globalCompositeOperation = 'lighter'; fx.globalAlpha = o * (0.7 + 0.3 * Math.sin(t * 3 * b.f + b.a));
      fx.drawImage(p.lamp, b.x + Math.sin(t * b.f + b.a) * 6 - b.r, b.y + Math.cos(t * b.f * 1.3 + b.a) * 2 - b.r, b.r * 2, b.r * 2);
      fx.globalCompositeOperation = 'source-over';
      continue;
    }
    b.age += dt; b.y += b.vy * dt; b.x += Math.sin(b.a + b.age * 5) * (b.kind === 'heart' ? 22 : 40) * dt;
    const k = b.age / b.life;
    if (k >= 1) continue;
    fx.globalAlpha = b.kind === 'heart' ? Math.min(1, k * 8) * (1 - k ** 3) : Math.min(1, k * 7) * (1 - k);
    if (b.kind === 'heart') { fx.drawImage(p.heart, b.x - b.r, b.y - b.r, b.r * 2, b.r * 2); continue; }
    fx.globalCompositeOperation = 'lighter';
    if (b.kind === 'spark') { fx.fillStyle = '#ffd27a'; fx.beginPath(); fx.arc(b.x, b.y, b.r, 0, 7); fx.fill(); } else { const r = b.r * (1.1 - 0.7 * k); fx.drawImage(p.flame[b.pic], b.x - r * 0.62, b.y - r * 1.25, r * 1.24, r * 2.3); }
    fx.globalCompositeOperation = 'source-over';
  }
  fx.globalAlpha = 1;
  bits = bits.filter(b => (b.kind === 'paper' ? b.y < H : b.kind === 'lamp' ? dim > 0 : b.age < b.life));
  if (hall() && !document.hidden && (bits.length || Object.keys(acts).length)) raf = requestAnimationFrame(paint);
  else { bits = []; for (const k of Object.keys(acts)) delete acts[k]; fx.clearRect(0, 0, W, H); fxCanvas.remove(); }
}

// ---------- when ----------
const measure = new ResizeObserver(() => fit());
for (const id of ['#hall', '#bigHall', '#floorScene']) measure.observe($(id));
const news = nextFrame(() => { fit(); light(); watchFilm(); });
for (const e of ['view:change', 'hall:move', 'render', 'engine:change', 'screen:placed']) on(e, news);
on('room:left', () => { wall.show(null); shining = ''; scene.replaceChildren(); fit(); });
window.addEventListener('resize', () => fit());
document.addEventListener('visibilitychange', () => { if (!document.hidden) news(); });
/** For the tests: the sleeve that hangs there whole, the light in the room, and what's in the air. */
window.__jam.hall = () => ({ hanging: wall.hanging, light: shining, effects: [...Object.keys(acts), ...coming], bits: bits.length });

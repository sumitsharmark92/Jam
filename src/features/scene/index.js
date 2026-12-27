// The hall: decides what hangs on the big screen, how bright it is, and when flames, confetti, phone lights or a red wash
// go through it. Only draws while somebody looks at it. Everyone's hall moves with the same clock, so a beat is a beat.
// Listens: view:change, sheet:change, screen:placed, render, engine:change, tick, room:left, hall:move
import './scene.css';
import { $ } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, gameRunning, waiting } from '../../core/state.js';
import { currentView, phone, sheetOpen } from '../../core/views.js';
import { calm } from '../../ui/effects.js';
import { hueOf } from '../../ui/faces.js';
import { fromHue } from '../../ui/light.js';
import { nextFrame } from '../../utils/frame.js';
import { store } from '../../utils/storage.js';
import { loadPicture } from '../../utils/pictures.js';
import { isPlaying, local, needsTap, nowPlaying, position } from '../../engine/index.js';
import { HALLS, Light } from './gl.js';

const scene = $('#scene'), photo = $('#scenePhoto'), fxCanvas = $('#sceneFx'), fx = fxCanvas.getContext('2d'), body = document.body;
let light = null, kind = '', W = 0, H = 0, cam = [0, 0, 1], wall = [57, 84, 276, 272];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** The place on the page this hall belongs to right now: the room, the television or the dance floor. */
const hall = () => (body.classList.contains('reels-on') ? null : body.classList.contains('floor-on') ? $('#floorScene') : body.classList.contains('big-on') && !body.classList.contains('watching') ? $('#bigHall') : currentView() === 'room' && S.roomCode ? $('#hall') : null);

// ---------- the graphics chip, or not ----------
let tried = false, chip = '';
function start() {
  if (tried) return;
  tried = true;
  try { light = new Light($('#sceneLight')); chip = light.name; } catch (e) { chip = e.message; return; } // the plain picture stays
  $('#sceneLight').addEventListener('webglcontextlost', e => { e.preventDefault(); body.classList.remove('lit'); light = null; });
  $('#sceneLight').addEventListener('webglcontextrestored', () => { tried = false; kind = ''; hanging = ''; start(); fit(); hangUp(); });
}

/** This device's chip can't keep up. The plain picture takes over, and stays for a month. */
function tooSlow() {
  const l = light;
  light = null; tweens.clear(); body.classList.remove('lit', 'plain-wall');
  store.set('jam:gl', `slow ${Date.now()}`);
  l.end();
  fit();
}
/** The first picture is drawn unseen, and only when the chip has really finished it does it take the place of the plain one. */
async function prove() {
  const l = light;
  if (l.proving) return;
  l.proving = true;
  paint(performance.now(), 0, true);
  const done = l.finishing();
  for (let last = performance.now(), waited = 0; !done();) {
    await new Promise(r => setTimeout(r, 40));
    if (light !== l) return;
    const now = performance.now();
    if (!document.hidden) waited += Math.min(1000, now - last);
    last = now;
    if (l.careful && waited > 2500) return tooSlow();
  }
  l.proved = true;
  body.classList.add('lit');
  wake();
}

// ---------- measuring: where does the page want everything? ----------
const tweens = new Map(), curve = (x1, y1, x2, y2) => x => { let lo = 0, hi = 1, t = x; const f = (a, b, k) => 3 * a * k * (1 - k) ** 2 + 3 * b * k * k * (1 - k) + k ** 3; for (let i = 0; i < 14; i++) { t = (lo + hi) / 2; if (f(x1, x2, t) < x) lo = t; else hi = t; } return f(y1, y2, t); };
const out = curve(0.2, 0.9, 0.25, 1);
/** Moves something over time. A new move of the same thing replaces the old one. */
function move(name, ms, step) {
  tweens.delete(name);
  if (calm() || document.hidden || ms <= 0) return step(1);
  tweens.set(name, { ms, step, from: performance.now() });
  wake();
}
function fit({ smooth = false } = {}) {
  const box = hall();
  scene.hidden = !box;
  if (!box) return;
  const home = box.closest('.tv, .floor') || body;
  if (scene.parentElement !== home) home.prepend(scene);
  const want = box.clientWidth > box.clientHeight * 1.05 && innerWidth >= 900 ? 'wide' : 'tall';
  if (box.dataset.hall !== want) box.dataset.hall = want;
  if (want !== kind) {
    kind = want; scene.dataset.hall = kind;
    start();
    light?.hall(kind).then(() => { hangUp(true); wake(); }).catch(() => { body.classList.remove('lit'); light = null; });
  }
  const unit = box.querySelector('.hall-unit').getBoundingClientRect(), w = box.querySelector('.wall').getBoundingClientRect(), z = unit.width / 100;
  if (!z || !w.width) return;
  // Below the hall it's dark anyway, so nothing is drawn there. An open sheet doesn't change the size: that would flicker.
  const height = Math.round(Math.min(innerHeight, box.getBoundingClientRect().bottom + 2));
  if (W !== innerWidth || !(sheetOpen() && H > height)) if (W !== innerWidth || H !== height) { W = innerWidth; H = height; resize(); }
  const h = HALLS[kind], to = [unit.left - h.top[0] * z, unit.top - h.top[1] * z, z];
  // A game uses the whole hall for its answers; the big screen itself stays where it always hangs.
  const on_ = box.id === 'hall' && gameRunning() ? (kind === 'wide' ? [238, 118, 424, 238.5] : [57, 84, 276, 272]) : [(w.left - to[0]) / z, (w.top - to[1]) / z, w.width / z, w.height / z];
  const a = [...cam], b = [...wall], set = k => { cam = a.map((v, i) => v + (to[i] - v) * k); wall = b.map((v, i) => v + (on_[i] - v) * k); place(); };
  if (smooth) move('cam', 520, set); else { tweens.delete('cam'); set(1); }
  wake();
}
function place() {
  if (light) { light.cam = cam; light.wall = wall; }
  const [x, y, k] = HALLS[kind].map, [w, h] = HALLS[kind].size;
  photo.style.cssText = `width:${w}px;height:${h}px;transform:translate(${(cam[0] + x * cam[2]).toFixed(1)}px, ${(cam[1] + y * cam[2]).toFixed(1)}px) scale(${(k * cam[2]).toFixed(4)})`;
  aim();
}
let sharp = Math.min(phone.matches ? 2 : 1.5, devicePixelRatio || 1);
function resize() {
  for (const c of [$('#sceneLight'), fxCanvas]) { c.style.width = `${W}px`; c.style.height = `${H}px`; }
  light?.size(W, H, sharp);
  fxCanvas.width = W; fxCanvas.height = H;
}

// ---------- what hangs on the big screen ----------
const drawn = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; };
/** Lettering made of small lamps, in whatever script the words are. */
function board(rows) {
  const w = kind === 'wide' ? 1280 : 720, h = 720, cols = kind === 'wide' ? 128 : 72, lines = Math.round((cols * h) / w);
  const t = drawn(cols, lines, x => {
    x.textAlign = 'center';
    let y = lines / 2 - rows.reduce((s, r) => s + r[1] * 1.25, 0) / 2;
    for (const [text, size, colour] of rows) {
      let px = size * 1.36;
      do x.font = `800 ${px}px Archivo, Anek, sans-serif`; while (x.measureText(text).width > cols - 6 && (px *= 0.92) > 5);
      x.fillStyle = colour; y += size; x.fillText(text, cols / 2, y); y += size * 0.42;
    }
  }), d = t.getContext('2d').getImageData(0, 0, cols, lines).data, k = w / cols;
  return drawn(w, h, g => {
    g.fillStyle = '#050506'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < cols * lines; i++) { const a = d[i * 4 + 3] / 255; g.fillStyle = a > 0.12 ? `rgb(${d[i * 4]} ${d[i * 4 + 1]} ${d[i * 4 + 2]} / ${Math.min(1, a * 1.3)})` : 'rgb(255 255 255 / .05)'; g.beginPath(); g.arc(((i % cols) + 0.5) * k, (Math.floor(i / cols) + 0.5) * k, k * (a > 0.12 ? 0.42 : 0.26), 0, 7); g.fill(); }
  });
}
/** Only light, in two colours: for a countdown or a game, which the page itself shows on the wall. */
const lamps_ = (a, b) => drawn(320, 320, g => { const r = g.createLinearGradient(0, 0, 320, 0); r.addColorStop(0.2, a); r.addColorStop(0.8, b); g.fillStyle = r; g.fillRect(0, 0, 320, 320); });
/** A song without a picture: its first letters, in its own light. */
const letters = m => drawn(480, 480, (g, w) => {
  const h = hueOf(m.author || m.title || ''), r = g.createRadialGradient(96, 0, 0, 96, 0, 560);
  r.addColorStop(0, fromHue(0.62, 0.15, h)); r.addColorStop(1, fromHue(0.24, 0.09, h + 30));
  g.fillStyle = r; g.fillRect(0, 0, w, w);
  g.fillStyle = '#fff'; g.font = '760 170px Archivo, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(m.title || '♪').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(x => x[0] || '').join('').toUpperCase() || '♪', w / 2, w / 2 + 8);
});
/** A square cover on a wide screen keeps all of itself; the rest of the screen glows in its colours. */
function widen(img) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  if (kind !== 'wide' || w > h * 1.3) return img;
  return drawn(1280, 720, g => {
    const small = drawn(24, 24, x => x.drawImage(img, 0, 0, 24, 24));
    g.imageSmoothingQuality = 'high'; g.filter = 'blur(28px) brightness(.62) saturate(1.3)'; g.drawImage(small, -60, -330, 1400, 1400);
    g.filter = 'none'; g.drawImage(img, (1280 - 720) / 2, 0, 720, 720);
  });
}
const load = src => new Promise((done, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => done(i); loadPicture(i, src, () => no(new Error('no picture'))); });
let hanging = '', plain = false;
async function hangUp(fresh = false) {
  if (!light?.ready || !S.room) return;
  const m = nowPlaying(), key = `${kind}|${!m ? (waiting() ? 'wait' : `empty|${S.roomCode}`) : m.hidden || gameRunning() ? 'game' : `${m.artBig || m.art || m.title}`}`;
  light.v.on = document.body.matches('.watching, .screening, .waiting') || m?.type === 'video' ? 0 : gameRunning() ? 0.1 : 1;
  if (key === hanging && !fresh) return;
  hanging = key;
  if (peeled?.key === key && peeled.there) { // a finger has already turned part of it
    const from = peeled.k; peeled = null;
    return move('turn', 1000 * (1 - from), k => { if (!light) return; light.v.mix = from + (1 - from) * k; if (k === 1) light.settle(); });
  }
  peeled = null;
  let img, own = false;
  if (!m || m.hidden || gameRunning()) {
    await document.fonts?.load('800 20px Archivo').catch(() => {});
    img = m || waiting() ? lamps_(...(m ? ['#ffa01e', '#ff3d6e'] : ['#ff9a3d', '#6d7bff'])) : board([['FRIENDS, COME IN', 6, '#ffb33a'], [S.offline ? 'HELLO' : S.roomCode, 15, '#ffffff']]);
  } else ({ img, own } = await pictureOf(m));
  if (hanging !== key || !light) return;
  let p;
  try { p = light.make(widen(img)); } catch { own = true; p = light.make(widen(letters(m || { title: S.room.name }))); } // this host doesn't share its pictures' pixels
  plain = own; body.classList.toggle('plain-wall', plain); // then the page itself shows the cover, over the wall
  if (!light.hung[0] || fresh || document.hidden || calm()) { light.hang(0, p); light.hang(1, p); light.v.mix = 0; tweens.delete('turn'); } else {
    light.settle(); light.hang(1, p);
    move('turn', 1000, k => { if (!light) return; light.v.mix = k; if (k === 1) light.settle(); });
  }
  if (light.proved) { body.classList.add('lit'); wake(); } else prove();
}
async function pictureOf(m) {
  for (const src of [m.artBig, m.art]) if (src) try { return { img: await load(src), own: false }; } catch { /* the next one */ }
  return { img: letters(m), own: !!m.art };
}
/** Turns the wall towards another song while a finger moves. Gives { to(0…1), back() }, or null when there's nothing to turn. */
let peeled = null;
export function peel(item) {
  if (!light?.proved || tweens.has('turn') || calm() || light.v.on === 0) return null;
  const mine = peeled = { key: `${kind}|${item.artBig || item.art || item.title}`, k: 0, there: false };
  pictureOf(item).then(({ img }) => { if (peeled !== mine || !light) return; try { light.hang(1, light.make(widen(img))); mine.there = true; } catch { peeled = null; } });
  return {
    to(k) { if (peeled !== mine || !mine.there) return; mine.k = k; light.v.mix = k; wake(); },
    back() { if (peeled !== mine) return; const from = mine.k; peeled = null; move('turn', 320, k => { if (light) light.v.mix = from * (1 - k); }); },
  };
}
/** A film or somebody's screen lights the hall with whatever is on it. */
let followed = 0;
function follow(now) {
  if (now - followed < 350) return;
  followed = now;
  const v = body.classList.contains('screening') ? $('.screen video') : nowPlaying()?.type === 'video' ? $('#fileVideo') : null;
  if (v?.readyState > 1 && !v.paused) try { light.follow(v); } catch { /* not readable: the light stays */ }
}

// ---------- effects: one tap, and everybody's hall does it ----------
let bits = [], torches = [], dim = 0, red = false;
const act = {}, since = (t, f) => now => f((now - t) / 1000);
const glow = drawn(64, 64, g => { const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); for (const [k, c] of [[0, '#fff'], [0.07, '#fff'], [0.13, 'rgb(226 238 255 / .6)'], [0.3, 'rgb(180 208 255 / .16)'], [1, 'rgb(150 190 255 / 0)']]) r.addColorStop(k, c); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
const lamp = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#fff';
const EFFECTS = {
  fire(t) { act.fire = since(t, s => (s > 1.9 ? null : Math.min(1, s / 0.12) * (s > 1.05 ? 1 - (s - 1.05) / 0.85 : 1))); if (!light) wash(t, 'rgb(255 120 20)', 1.4); },
  love(t) { wash(t, 'rgb(255 20 50)', 1.7); },
  doors(t) { act.flash = since(t, s => (s > 2 ? null : Math.min(1, s / 0.35) * (1 - s / 2))); scene.style.setProperty('--wash', 'rgb(230 238 255 / .4)'); },
  paper() {
    const c = [lamp('--a'), lamp('--b'), '#ffffff', lamp('--a')], n = Math.min(260, Math.round(W / 3)) + 30;
    if (bits.length < 600) for (let i = 0; i < n; i++) bits.push({ x: Math.random() * W, y: -20 - Math.random() * H * 0.35, vy: 110 + Math.random() * 150, a: Math.random() * 6.3, s: 2 + Math.random() * 5, w: 5 + Math.random() * 5, h: 8 + Math.random() * 7, c: c[i % 4], r: Math.random() * 6.3 });
  },
  phones(t) {
    const [x0, x1, y0, y1] = HALLS[kind].torches;
    torches = Array.from({ length: kind === 'wide' ? 220 : 120 }, () => { const d = Math.random() ** 0.8; return { x: x0 + Math.random() * (x1 - x0), y: y0 + d * (y1 - y0) + Math.random() * 8, s: 5 + d * 10, o: Math.random(), a: Math.random() * 6.3, f: 0.8 + Math.random() }; });
    act.dim = since(t, s => (s > 6 ? null : Math.min(1, s / 0.8) * (s > 5 ? 6 - s : 1)));
  },
};
function wash(t, colour, ms) {
  if (light) { light.v.wash = colour.match(/\d+/g).slice(0, 3).map(v => v / 255); red = true; } else scene.style.setProperty('--wash', colour);
  act.flash = since(t, s => (s > ms ? null : s < 0.12 ? s / 0.12 : 1 - (s - 0.12) / (ms - 0.12)));
}
/** 'fire', 'paper', 'phones', 'love' or 'doors'. Does nothing for people who asked for less motion. */
export function effect(what) {
  if (calm() || !hall() || document.hidden || !EFFECTS[what]) return;
  EFFECTS[what](performance.now());
  wake();
}
const value = (k, now) => { const v = act[k]?.(now); if (v == null) { delete act[k]; return 0; } return v; };

// ---------- the spotlight ----------
let lit = null, spotOn = 0, target = [195, 520];
/** Follows whoever is talking: an element, and the colour of its person. Null turns it off. */
export function spotlight(node, colour = '#ffffff') { lit = node ? { node, colour: colour.match(/\w\w/g).map(h => parseInt(h, 16) / 255) } : null; aim(); wake(); }
function aim() { if (!lit?.node.isConnected) return; const r = lit.node.getBoundingClientRect(); target = [(r.left + r.width / 2 - cam[0]) / cam[2], (r.top + r.height * 0.35 - cam[1]) / cam[2]]; }

// ---------- time ----------
let heardAt = 0, heard = 0;
const listen_ = () => { heard = position(); heardAt = performance.now(); };
/** Beats per minute as people move to it, or 0 when nobody told us (radio, YouTube). */
const pace = () => { const b = nowPlaying()?.bpm; return b >= 60 && b <= 200 ? (b > 150 ? b / 2 : b) : 0; };
const running = () => isPlaying() && !local.stopped && !needsTap();
function setBeat() {
  const beat = 60 / (pace() || 84), sync = -(position() % (beat * 4)); // everyone's crowd moves together
  // Only on those who dance: on the page itself, every style there would be worked out again just as the song starts.
  for (const { style } of document.querySelectorAll('.row-of, #floorScene')) { style.setProperty('--beat', `${beat.toFixed(3)}s`); style.setProperty('--sync', `${sync.toFixed(3)}s`); }
}
let raf = 0, last = 0, sum = 0, count = 0, power = 1, messy = false;
const awake = () => !document.hidden && !!hall();
const busy = () => !!light?.proved || tweens.size || bits.length || Object.keys(act).length;
function wake() {
  if (raf || !awake()) return;
  if (calm()) return paint(performance.now(), 0.016);
  last = performance.now();
  raf = requestAnimationFrame(loop);
}
function loop(now) {
  raf = 0;
  if (!awake() || !busy()) return;
  const d = now - last, quiet = sheetOpen() || !running();
  if (d >= (quiet && !tweens.size && !Object.keys(act).length ? 31 : 0)) {
    last = now;
    paint(now, Math.min(0.05, d / 1000));
    if (light?.proved && !quiet) keepUp(Math.min(400, d));
  }
  raf = requestAnimationFrame(loop);
}
/** A phone that can't keep up gets fewer pixels, not fewer pictures a second. If that isn't enough, it gets the plain picture. */
function keepUp(d) {
  sum += d; count++;
  if (count < 45 && !(count >= 10 && sum / count > 100)) return;
  const each = sum / count;
  sum = count = 0;
  if (each > 21.5 && sharp > 0.7) { sharp = Math.max(0.7, sharp * (each > 60 ? 0.5 : 0.78)); light.size(W, H, sharp); } else if (each > 70 && light.careful) tooSlow();
}
function paint(now, dt, first = false) {
  for (const [name, t] of tweens) { const k = Math.min(1, (now - t.from) / t.ms); if (k >= 1) tweens.delete(name); t.step(out(Math.max(0, k))); }
  const on_ = running(), bpm = pace(), pos = heard + (on_ ? (now - heardAt) / 1000 : 0), beats = (pos * (bpm || 60)) / 60, ease = r => (dt ? 1 - Math.exp(-dt * r) : 1);
  dim = value('dim', now);
  const flash = value('flash', now), fire = value('fire', now);
  power += ((on_ ? 1 - dim * 0.66 : nowPlaying() ? 0.34 : 0.62) - power) * ease(7);
  spotOn += ((lit ? 1 : 0) - spotOn) * ease(6);
  if (light?.proved || first) {
    const v = light.v;
    follow(now);
    v.power = power * (lit ? 0.84 : 1); v.fire = fire; v.flash = flash;
    if (!flash && red) { v.wash = [0, 0, 0]; red = false; }
    if (lit) { const go = v.spot[2] < 0.05 ? 1 : ease(8); v.spot[0] += (target[0] - v.spot[0]) * go; v.spot[1] += (target[1] - v.spot[1]) * go; v.spotCol = lit.colour; }
    v.spot[2] = spotOn;
    v.jump = on_ && bpm ? 1 : on_ ? 0.35 : 0;
    light.draw((now / 1000) % 600, !on_ ? 0.12 : bpm ? Math.exp(-(beats % 1) * 4.4) : 0.42 + 0.2 * Math.sin(now / 1100), beats * Math.PI);
  } else { scene.style.setProperty('--power', power.toFixed(2)); scene.style.setProperty('--flash', flash.toFixed(2)); }
  flying(now, dt);
}
function flying(now, dt) {
  if (!bits.length && !dim) { if (messy) { fx.clearRect(0, 0, W, H); messy = false; } return; }
  messy = true;
  fx.clearRect(0, 0, W, H);
  if (dim) {
    fx.globalCompositeOperation = 'lighter';
    const t = now / 1000;
    for (const p of torches) { const o = clamp(dim * 1.9 - p.o, 0, 1); if (!o) continue; const x = cam[0] + (p.x + Math.sin(t * p.f + p.a) * 5) * cam[2], y = cam[1] + (p.y + Math.cos(t * p.f * 1.3 + p.a) * 2) * cam[2], r = p.s * 2.1 * cam[2]; fx.globalAlpha = o * (0.7 + 0.3 * Math.sin(t * 3 * p.f + p.a)); fx.drawImage(glow, x - r, y - r, r * 2, r * 2); }
    fx.globalCompositeOperation = 'source-over';
  }
  for (const p of bits) {
    p.y += p.vy * dt; p.a += p.s * dt; p.x += Math.sin(p.a * 0.8) * 26 * dt; p.r += 2.4 * dt;
    fx.save(); fx.translate(p.x, p.y); fx.rotate(p.r); fx.scale(1, Math.cos(p.a)); fx.globalAlpha = clamp((H - 20 - p.y) / 90, 0, 1); fx.fillStyle = p.c; fx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); fx.restore();
  }
  bits = bits.filter(p => p.y < H); fx.globalAlpha = 1;
}

// ---------- when ----------
const measure = new ResizeObserver(() => fit());
for (const id of ['#hall', '#bigHall', '#floorScene']) if ($(id)) measure.observe($(id));
measure.observe($('#stage'));
const news = nextFrame(() => { listen_(); if (!hall()) return; fit(); hangUp(); if (changedSong()) setBeat(); wake(); });
let beatOf = '';
const changedSong = () => { const m = nowPlaying(), k = `${m?.id}|${isPlaying()}|${S.room?.at}`; if (k === beatOf) return false; beatOf = k; return true; };
on('view:change', news);
on('hall:move', news);
on('render', news);
on('engine:change', news);
on('screen:placed', news);
on('tick', listen_);
on('sheet:change', () => requestAnimationFrame(() => fit({ smooth: true })));
on('room:left', () => { hanging = ''; lit = null; fit(); });
window.addEventListener('resize', () => fit());
document.addEventListener('visibilitychange', () => { if (!document.hidden) { listen_(); setBeat(); wake(); } });
/** For the tests: what the hall is doing. */
window.__jam.hall = () => ({ lit: !!light?.proved, chip, kind, hanging, sharp, power: Number(power.toFixed(2)), cam, wall, effects: Object.keys(act), bits: bits.length });

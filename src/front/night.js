// The night: a television, with the dance floor on it. The same five people, larger, moving to the kick. In every four bars one flame
// and one burst of confetti land on the beat.
import { BAR, BEAT, each, kick, still, whenStill } from './clock.js';
import { $, $$, put } from './dom.js';

const tv = $('.f-tv'), crowd = $$('.f-crowd .f-who'), back = $('.f-fire'), front = $('.f-burst'), COLOURS = ['#e23b3b', '#39e37a', '#9b5cff', '#f3e7cf', '#ff4fa3'];

/** A canvas as large as it's shown, wiped clean. While there's nothing on it, it's hidden: a phone copies every canvas for every frame. */
function sheet(canvas) {
  canvas.hidden = false;
  const w = canvas.clientWidth, h = canvas.clientHeight, dots = Math.min(2, devicePixelRatio || 1), c = canvas.getContext('2d');
  if (canvas.width !== Math.round(w * dots)) { canvas.width = Math.round(w * dots); canvas.height = Math.round(h * dots); }
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.setTransform(dots, 0, 0, dots, 0, 0);
  return [c, w, h, dots];
}

/** The same handful every time: where each piece is follows from the time alone, so nothing has to be kept. */
const luck = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const PAPER = Array.from({ length: 190 }, (_, i) => ({ a: -Math.PI / 2 + (luck(i) - 0.5) * 2, v: 0.35 + luck(i + 200) * 1.05, turn: luck(i + 400) * 6.3, spin: (luck(i + 600) - 0.5) * 18, size: 0.6 + luck(i + 800) * 0.6, colour: COLOURS[i % 5] }));
function confetti(s) {
  const gone = Math.max(0, (s - 1) / 0.9); // s: seconds since it landed
  if (s < 0 || gone >= 1) { front.hidden = true; return; }
  const [c, w, h, dots] = sheet(front);
  for (const p of PAPER) {
    const drag = 2.7, run = (1 - Math.exp(-drag * s)) / drag, x = w * 0.5 + Math.cos(p.a) * p.v * run * h * 3, y = h * 0.86 + Math.sin(p.a) * p.v * run * h * 2.7 + (s - run) * h * 0.36;
    const flat = Math.abs(Math.cos(p.turn + p.spin * s)), r = Math.max(1.6, h * 0.0085) * p.size, a = p.turn + p.spin * 0.35 * s, co = Math.cos(a) * dots, si = Math.sin(a) * dots;
    c.globalAlpha = (1 - gone) * (0.6 + 0.4 * flat);
    c.fillStyle = p.colour;
    c.setTransform(co, si, -si, co, x * dots, y * dots);
    c.fillRect(-r, -r * 0.6 * flat, r * 2, Math.max(1 / dots, r * 1.2 * flat));
  }
}

const fire = new Image(), STILLS = 16, LASTS = 1.05; // sixteen pictures of one flame, eight to a row; in seconds
fire.src = '/stage/flame.webp';
function flame(s, side) {
  const n = Math.floor((s / LASTS) * STILLS);
  if (s < 0 || n >= STILLS || !fire.naturalWidth) { back.hidden = true; return; }
  const [c, w, h] = sheet(back);
  const fw = fire.naturalWidth / 8, fh = fire.naturalHeight / 2, tall = h * 0.97, wide = (tall * fw) / fh, x = w * side, strong = Math.min(1, s / 0.12) * Math.max(0, 1 - s / LASTS), light = c.createRadialGradient(x, h * 0.7, 0, x, h * 0.7, h * 0.62);
  light.addColorStop(0, `rgb(255 110 40 / ${0.34 * strong})`); light.addColorStop(0.45, `rgb(220 60 20 / ${0.1 * strong})`); light.addColorStop(1, 'rgb(180 30 10 / 0)');
  c.fillStyle = light; c.fillRect(0, 0, w, h);
  c.globalAlpha = Math.min(1, (STILLS - (s / LASTS) * STILLS) / 5);
  c.drawImage(fire, (n % 8) * fw, Math.floor(n / 8) * fh, fw, fh, x - wide / 2, h - tall, wide, tall);
  c.globalAlpha = 1;
}

const scene = $('#f-night');
let began = 0, last = 0;
each(scene, t => {
  if (t - last > 600) began = Math.floor(t / BAR); // they've just come in: from the beginning, please
  last = t;
  const n = (Math.floor(t / BAR) - began) % 8, s = (t % BAR) / 1000, side = Math.floor(t / (2 * BEAT)) % 2 ? 1 : -1; // one step to the left, one to the right
  put(tv, '--k', kick(t));
  crowd.forEach((p, j) => {
    const own = kick(t - j * 40);
    put(p, '--k', own); put(p, '--hop', own);
    p.style.setProperty('--lean', `${(side * (j % 2 ? -1 : 1) * 2.2 * own).toFixed(2)}deg`);
  });
  flame(n % 4 === 1 ? s : -1, n === 1 ? 0.056 : 0.944);
  confetti(n % 4 === 3 ? s : -1);
});
/** Somebody who wants no movement sees both at once, at their best, standing still. */
const once = () => { if (still() && scene.classList.contains('seen')) { flame(0.34, 0.056); confetti(0.42); } };
whenStill(once);
fire.onload = once;

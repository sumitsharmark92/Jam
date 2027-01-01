// The second: the same waveform on three phones, and one line that goes through all of them: now. It steps on every beat.
// The phone in the middle can be late, as if it played through a Bluetooth speaker: its line stays behind, by as much as it's late.
import { BEAT, each, kick, now, still, steps, whenStill } from './clock.js';
import { $, $$, put } from './dom.js';

const phones = $$('.f-second .f-phone').map(el => ({ el, canvas: $('canvas', el), late: el.classList.contains('f-late') }));
const slide = $('#f-late'), by = $('.f-second .f-by'), HEIGHT = 0.4, EACH = 0.15; // where "now" is, and how long a beat is, in heights of a phone
let late = 0, foot = 0.78; // (how far down the middle one its song may go: its slider is under it)
new ResizeObserver(() => { foot = slide.parentElement.offsetTop / (phones[1].el.clientHeight || 1) || foot; place(); }).observe(slide.parentElement);

// How loud the song is, eight to a beat: a kick, a snap, a softer kick, a snap.
const LOUD = [1, 0.74, 0.5, 0.36, 0.46, 0.34, 0.26, 0.3, 0.6, 0.4, 0.3, 0.24, 0.42, 0.3, 0.22, 0.26, 0.82, 0.6, 0.42, 0.32, 0.44, 0.32, 0.26, 0.32, 0.56, 0.38, 0.28, 0.24, 0.5, 0.38, 0.46, 0.3];
const loud = i => LOUD[((i % 32) + 32) % 32] * (0.84 + 0.24 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1));

function draw(phone, t, live) {
  const { el, canvas, late: slow } = phone, w = canvas.clientWidth, h = canvas.clientHeight, dots = Math.min(2, devicePixelRatio || 1), k = kick(t - (slow ? late : 0)), p = steps(t);
  put(el, '--k', k);
  const looks = [w, h, dots, live, slow && late, slow && foot, p.toFixed(3), k.toFixed(2)].join(); // most of the time the picture is still the same: then it can stay
  if (looks === phone.looks) return;
  phone.looks = looks;
  if (canvas.width !== Math.round(w * dots)) { canvas.width = Math.round(w * dots); canvas.height = Math.round(h * dots); }
  const c = canvas.getContext('2d'), beat = h * EACH, room = h * HEIGHT, behind = slow ? (late / BEAT) * beat : 0, line = room - behind;
  c.setTransform(dots, 0, 0, dots, 0, 0);
  c.clearRect(0, 0, w, h);
  c.lineCap = 'round';
  c.lineWidth = Math.max(2, beat * 0.052);
  for (let i = Math.ceil((p - HEIGHT / EACH) * 8); i < (p + (1 - HEIGHT) / EACH) * 8; i++) {
    const y = room + (i / 8 - p) * beat, far = Math.min((y - h * 0.09) / (h * 0.12), (h * (slow ? foot : 0.97) - y) / (h * 0.14), 1);
    if (far <= 0) continue;
    const half = loud(i) * w * 0.33 * (1 + 0.1 * k * Math.exp(-(((y - line) / beat) ** 2) * 6)), past = y <= line + 0.5;
    c.globalAlpha = far * (past ? 0.94 : 0.36);
    c.strokeStyle = past ? live : '#f4f1ea';
    c.beginPath(); c.moveTo(w / 2 - half, y); c.lineTo(w / 2 + half, y); c.stroke();
  }
  c.fillStyle = live;
  if (behind > 0.5) { c.globalAlpha = 0.4; c.fillRect(0, room - 0.5, w, 1); } // where the room is
  const wide = beat * 0.34, glow = c.createLinearGradient(0, line - wide, 0, line + wide); // the line shines when the kick goes through it
  glow.addColorStop(0, 'transparent'); glow.addColorStop(0.5, live); glow.addColorStop(1, 'transparent');
  c.globalAlpha = 0.1 + 0.4 * k; c.fillStyle = glow; c.fillRect(0, line - wide, w, wide * 2); c.fillStyle = live;
  c.globalAlpha = 1; c.fillRect(0, line - 1, w, 2);
}
function all(t) {
  const live = getComputedStyle(slide).getPropertyValue('--live') || '#ff4d2e';
  phones.forEach(p => draw(p, t, live));
}
each($('#f-second'), all);

/** One moment, for somebody who wants no movement: on the kick. */
function once() { if (still()) all(Math.floor(now() / (4 * BEAT)) * 4 * BEAT + 70 + late); }
whenStill(once);
/** Puts the number beside the line that stays behind. */
function place() {
  by.hidden = !late;
  by.textContent = late ? `+${late} ms` : '';
  by.style.setProperty('--away', `${-(late / BEAT) * EACH * phones[1].el.clientHeight}px`);
  once();
}
slide.addEventListener('input', () => {
  late = Number(slide.value);
  slide.style.setProperty('--at', `${(late / 400) * 100}%`);
  slide.setAttribute('aria-valuetext', late ? `${late} milliseconds late` : 'On time');
  place();
});
addEventListener('load', () => slide.dispatchEvent(new Event('input'))); // (a browser may have put back where it was)

// The room: five people who feel the same kick, the light on the walls, the hairline that counts the bars, and the proof in the
// corner: what this phone shows (or plays) and where the room is.
import { SONG, at, each, kick, now, still, steps } from './clock.js';
import { $, $$, put } from './dom.js';
import { heard } from './sound.js';

const people = $$('.f-room .f-who'), wash = $('.f-wash'), line = $('.f-clockline i'), youClock = $('#youClock'), roomClock = $('#roomClock');

// 40 ms from one to the next: a choir, not a metronome. Without a name your own place has no light yet.
each($('#f-room'), t => {
  people.forEach((p, i) => put(p, '--k', p.classList.contains('f-you') && !p.classList.contains('on') ? 0 : kick(t - i * 40)));
  // Sixteen beats fill the line, a step on each. On the next one it runs empty and starts again.
  const p = (steps(t) + 1) % 16, out = p > 15 ? p - 15 : 0;
  put(line, '--from', out && out < 0.5 ? out * 2 : 0);
  put(line, '--to', !out ? (p + 1) / 16 : out < 0.5 ? 1 : (out * 2 - 1) / 16);
});
each($('#front'), t => put(wash, '--breath', 0.5 - 0.5 * Math.cos((t / 8000) * 2 * Math.PI)));

const two = n => String(n).padStart(2, '0');
const say = ms => { const c = Math.floor(ms / 10); return `${Math.floor(c / 6000)}:${two(Math.floor(c / 100) % 60)}.${two(c % 100)}`; };
let shown = 0;
/** `you` is what this phone is doing: the sound that leaves its speaker now, or else the picture it's drawing now. */
function clocks(stamp) {
  youClock.textContent = say((heard() ?? at(stamp)) % SONG);
  roomClock.textContent = say(now() % SONG);
}
const corner = $('.f-corner');
each(corner, (t, stamp) => { if (stamp - shown > 48) { shown = stamp; clocks(stamp); } });
setInterval(() => { if (still() && !document.hidden && corner.classList.contains('seen')) requestAnimationFrame(clocks); }, 1000); // (nothing runs then: once a second is enough)

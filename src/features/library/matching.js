// The names in an open list are looked up as they come into view: what's on the screen, a few at a time, and never faster than the
// server lets anybody ask. So a list says "No match" before somebody counts on a song. What was found, or wasn't, comes back
// through the library (library:change), and the row is drawn anew.
import { setText } from '../../ui/dom.js';
import { lookUp } from '../songs/lookup.js';

const AT_ONCE = 3, STEADY = 250, FIRST = 12, EACH = 650; // in view for 250 ms, not just flying past. Twelve at once, then one every 650 ms
let io = null, busy = 0, timer = 0, left = FIRST, at = 0, trouble = () => {};
const seen = new Map(), songs = new WeakMap();

export function unwatch() { io?.disconnect(); io = null; seen.clear(); clearTimeout(timer); timer = 0; }
/** `rows`: [[li, song], …], the ones nobody has looked up yet. `onTrouble(why)`: nobody could say just now, so it stops. */
export function watch(rows, root, onTrouble) {
  unwatch();
  trouble = onTrouble;
  if (!rows.length) return;
  io = new IntersectionObserver(all => { for (const e of all) if (e.isIntersecting) seen.set(e.target, performance.now()); else seen.delete(e.target); soon(); }, { root });
  for (const [li, song] of rows) { songs.set(li, song); io.observe(li); }
}
function soon(ms = STEADY) { if (!timer && io && seen.size) timer = setTimeout(next, ms); }
async function next() {
  timer = 0;
  if (!io || busy >= AT_ONCE) return;
  const now = performance.now(), li = [...seen].find(([, since]) => now - since >= STEADY - 10)?.[0];
  if (!li) return soon();
  left = Math.min(FIRST, left + (now - at) / EACH); at = now;
  if (left < 1) return soon((1 - left) * EACH);
  left--;
  seen.delete(li); io.unobserve(li);
  const sign = li.querySelector('.match'), mine = io;
  setText(sign, 'Looking…');
  busy++;
  soon(60);
  const { why } = await lookUp(songs.get(li));
  busy--;
  if (why === 'later' || why === 'offline') { setText(sign, ''); if (mine === io) { unwatch(); trouble(why); } return; }
  soon(60);
}

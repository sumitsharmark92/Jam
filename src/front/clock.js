// The one clock of the first screen. Everything that moves asks it what time it is, so nothing can drift away from anything else.
// It counts the time of day, not the time since the page was opened: two phones side by side show the same beat.
export const BEAT = 60000 / 92, BAR = 4 * BEAT, SONG = 64 * BAR; // in milliseconds

const from = Date.now() - performance.now();
/** A moment as the browser counts them (performance.now(), the stamp of a frame), as the time of day. */
export const at = stamp => from + stamp;
export const now = () => at(performance.now());

/** cubic-bezier(.2, .8, .2, 1): how everything here gets from one place to the next. */
export function ease(x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let s = x;
  for (let i = 0; i < 6; i++) { // (Newton: which point of the curve lies above x)
    const over = 0.6 * s * (1 - s) + s ** 3 - x, slope = 0.6 - 1.2 * s + 3 * s * s;
    s = Math.min(1, Math.max(0, s - over / slope));
  }
  return 2.4 * s * (1 - s) ** 2 + 3 * s * s * (1 - s) + s ** 3;
}

const HARD = [1, 0, 0.55, 0], RISE = 70, FALL = 300; // the kick on 1, softer on 3
/** How hard the kick is felt at this moment, 0 to 1: there at once, then it settles. It never swings past its rest. */
export function kick(t) {
  const b = t / BEAT, n = Math.floor(b), i = n % 4, back = HARD[i] ? 0 : 1, since = (b - n + back) * BEAT;
  return HARD[(i + 4 - back) % 4] * (since < RISE ? ease(since / RISE) : Math.exp((RISE - since) / FALL));
}
/** The beats gone by. Each one is a step of 200 ms, and then it's still until the next. */
export function steps(t) {
  const b = t / BEAT, n = Math.floor(b);
  return n - 1 + ease(((b - n) * BEAT) / 200);
}

// ---------- less movement ----------
const asked = matchMedia('(prefers-reduced-motion: reduce)'), posed = [];
/** Somebody who asked for less movement, on their phone or in the app's settings, gets the strongest moment, standing still
 *  (see the end of front.css). So does somebody who's in a room: a song of their own is on, and this clock isn't its beat. */
export const still = () => asked.matches || document.body.matches('.calm, .in-room');
/** Calls `draw` for a still picture: when that's wanted, and whenever it has to be drawn again. */
export const whenStill = draw => { posed.push(draw); };
const pose = () => { if (still()) posed.forEach(draw => draw()); run(); };
asked.addEventListener('change', pose);
addEventListener('resize', pose);

// ---------- who can be seen ----------
// As long as anything in a page is being watched for coming into view, also something that's put away, Chrome wakes the whole page for
// every picture a moving light makes. So nobody watches the first screen while a room, or another page, stands in its place.
const watched = [];
let away = false;
/** Tells `then` which of `what` come into view and go out of it, as long as the first screen is there. */
export function watch(what, then, options) {
  const io = new IntersectionObserver(then, options);
  watched.push([io, what]);
  if (!away) for (const e of what) io.observe(e);
}
/** The app puts the first screen away, and takes it out again. */
export function putAway(yes) {
  if (yes === away) return;
  away = yes;
  for (const [io, what] of watched) { io.disconnect(); if (!away) for (const e of what) io.observe(e); }
  if (away) for (const p of parts) { p.seen = false; p.where.classList.remove('seen'); }
}

// ---------- the frames ----------
const parts = [];
/** Calls `draw(t, stamp)` on every frame while `where` can be seen. (Then it has the class `seen`; what's drawn in the others is put away.) */
export function each(where, draw) {
  const part = { where, draw, seen: false };
  parts.push(part);
  watch([where], all => {
    part.seen = !away && all.at(-1).isIntersecting;
    where.classList.toggle('seen', part.seen);
    pose();
  }, { threshold: 0.01 });
}
let running = 0;
function frame(stamp) {
  running = 0;
  const t = at(stamp);
  for (const p of parts) if (p.seen) p.draw(t, stamp);
  run();
}
/** Goes on as long as somebody can see any of it: in a room this page is put away, and costs nothing. */
function run() {
  if (!running && !still() && parts.some(p => p.seen)) running = requestAnimationFrame(frame);
}
/** The app's own setting for less movement was changed, or somebody came into a room or left it. */
export const again = pose;

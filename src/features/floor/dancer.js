// One dancer: somebody in their light, stepped out of the row onto the floor. Everything moves by transform and opacity only, and
// only on the song's beat: a step on the kick, and for a move one pose after the other, each reached within 200 ms.
import { el } from '../../ui/dom.js';
import { calm } from '../../ui/effects.js';
import { lightFor, lookOf } from '../../ui/faces.js';
import { EASE, feel } from '../../ui/kick.js';

const hash = s => { let h = 11; for (const c of String(s)) h = (h * 33 + c.codePointAt(0)) >>> 0; return h; };
export function dancer(u, mine) {
  const d = el('div', 'dancer', el('i', 'cast'), el('div', 'fig', el('i', 'shade')), el('b', null, mine ? 'You' : u.name));
  d.style.setProperty('--c', lightFor(u, mine));
  d.style.setProperty('--p', `url(/stage/${mine ? 'me' : 'who'}-${lookOf(u) + 1}.webp)`);
  d.dataset.pid = u.pid;
  return d;
}
/** Up on the kick and a little to one side, on 3 a smaller step to the other. Who begins to which side is always the same. */
export function dance(d, kick) {
  const full = d.classList.contains('dj'), sig = kick.going && !calm() ? `${kick.bar()}|${full}` : ''; // whose song it is stands in full light all the time
  if (d.sig !== sig) {
    d.steps?.forEach(a => a.cancel());
    d.sig = sig; d.steps = null;
    if (!sig) return;
    const side = hash(d.dataset.pid) % 2 ? 3.4 : -3.4, bar = kick.bar(), o = { duration: bar, iterations: Infinity };
    d.steps = [d.querySelector('.fig').animate(feel(bar, (k, half) => ({ transform: `translateY(${(-9 * k).toFixed(2)}%) rotate(${((half ? -side : side) * k).toFixed(2)}deg)` })), o),
      ...(full ? [] : [d.querySelector('.shade').animate(feel(bar, k => ({ opacity: (0.45 - 0.45 * k).toFixed(3) })), o)])];
  }
  const from = kick.began() + (hash(d.dataset.pid) % 5) * 40; // a choir, not a metronome
  d.steps?.forEach(a => { a.startTime = from; });
}
/** They leave the floor. */
export function still(d) { d.steps?.forEach(a => a.cancel()); d.steps = null; d.sig = ''; }
/** The moves: a pose for every half beat. */
const again = (n, ...poses) => Array.from({ length: n }, () => poses).flat();
export const MOVES = {
  jump: ['Jump', again(2, 'translateY(-46%)', 'none')],
  spin: ['Spin', again(2, 'scaleX(-1)', 'none')],
  wave: ['Wave', again(4, 'rotate(-14deg)', 'rotate(14deg)')],
  clap: ['Clap', again(4, 'scale(1.09)', 'none')],
  arms: ['Arms up', ['translateY(-26%)', 'translateY(-26%)', 'translateY(-16%)', 'translateY(-26%)', 'translateY(-16%)', 'translateY(-26%)', 'translateY(-16%)', 'translateY(-26%)']],
};
/** Plays one from the next beat on. Gives how long it takes, in ms. */
export function perform(d, move, kick) {
  const poses = MOVES[move][1], half = kick.bar() / 8, all = half * poses.length + 200, delay = kick.wait();
  if (calm()) return 1600;
  const frames = poses.flatMap((p, i) => [{ transform: p, offset: (i * half + 200) / all }, { transform: p, offset: Math.min(1, ((i + 1) * half) / all), easing: EASE }]);
  d.steps?.[1]?.cancel(); // in full light while it lasts
  const a = d.querySelector('.fig').animate([{ transform: 'none', offset: 0, easing: EASE }, ...frames, { transform: 'none', offset: 1 }], { duration: all, delay });
  a.onfinish = () => { if (d.isConnected) { d.sig = null; dance(d, kick); } }; // (why the steps begin anew: see `once` in ui/capsules.js)
  return delay + all;
}
/** Where the nth person stands until they pick a spot: nobody before anybody else, and the middle at the back stays free for
 *  whoever's song is on. A large floor (wide, in px) brings a few people closer together. From the 16th on they fill the gaps. */
const SPOTS = [[50, 97], [23, 80], [77, 80], [11, 38], [89, 38], [36, 61], [64, 61], [8, 98], [92, 98], [35, 100], [65, 100], [7, 62], [93, 62], [32, 26], [68, 26], [50, 66]];
export const spot = (n, wide = 0) => {
  const [x, y] = SPOTS[n] || [9 + ((0.2 + n * 0.7548776662) % 1) * 82, 30 + ((0.55 + n * 0.569840291) % 1) * 66];
  return { x: 50 + (x - 50) * Math.max(0.5, Math.min(1, 1060 / (wide || 1))), y };
};

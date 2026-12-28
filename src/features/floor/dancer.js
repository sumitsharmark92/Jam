// One dancer: somebody's bar of light, stepped down from the row, with their name in it. Everything moves by transform only.
import { el } from '../../ui/dom.js';
import { colourOf, lookOf } from '../../ui/faces.js';

const hash = s => { let h = 11; for (const c of String(s)) h = (h * 33 + c.codePointAt(0)) >>> 0; return h; };
export function dancer(u, mine) {
  const name = mine ? 'You' : u.name, d = el('div', `dancer way${hash(u.pid) % 3}`, el('div', 'fig', el('i'), el('i'), el('b', null, name)));
  d.style.setProperty('--fc', colourOf(u));
  d.style.setProperty('--p', `url(/stage/bar-${lookOf(u) + 1}.webp)`);
  if ([...name].length > 6) d.style.setProperty('--st', '80%');
  d.dataset.pid = u.pid;
  return d;
}
/** Where the nth person stands until they pick a spot: nobody before anybody else, and the middle at the back stays free for
 *  whoever's song is on. A large floor (wide, in px) brings a few people closer together. From the 16th on they fill the gaps. */
const SPOTS = [[50, 97], [23, 80], [77, 80], [11, 38], [89, 38], [36, 61], [64, 61], [8, 98], [92, 98], [35, 100], [65, 100], [7, 62], [93, 62], [32, 26], [68, 26], [50, 66]];
export const spot = (n, wide = 0) => {
  const [x, y] = SPOTS[n] || [9 + ((0.2 + n * 0.7548776662) % 1) * 82, 30 + ((0.55 + n * 0.569840291) % 1) * 66];
  return { x: 50 + (x - 50) * Math.max(0.5, Math.min(1, 760 / (wide || 1))), y };
};

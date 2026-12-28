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
/** Where the nth person stands until they pick a spot: spread evenly, however many come. */
export const spot = n => ({ x: 9 + ((0.2 + n * 0.7548776662) % 1) * 82, y: 30 + ((0.55 + n * 0.569840291) % 1) * 66 });

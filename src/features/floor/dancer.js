// One dancer: somebody's own figure from the front row, with their name. Everything moves by transform only.
import { el } from '../../ui/dom.js';
import { colourOf, figureOf } from '../../ui/faces.js';

const hash = s => { let h = 11; for (const c of String(s)) h = (h * 33 + c.codePointAt(0)) >>> 0; return h; };
export function dancer(u) {
  const img = el('img'), d = el('div', `dancer way${hash(u.pid) % 3}`, el('div', 'fig', img), el('span', 'who cut', u.name));
  img.src = figureOf(u); img.alt = ''; img.draggable = false;
  d.style.setProperty('--fc', colourOf(u));
  d.dataset.pid = u.pid;
  return d;
}
/** Where the nth person stands until they pick a spot: spread evenly, however many come. */
export const spot = n => ({ x: 9 + ((0.2 + n * 0.7548776662) % 1) * 82, y: 14 + ((0.55 + n * 0.569840291) % 1) * 78 });

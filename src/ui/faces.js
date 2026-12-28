// How people look: a figure in front of their own light. Eight figures, each with a colour (shared/looks.js).
import { el, icon } from './dom.js';
import { HEARTS as FACES, lookOf } from '../../shared/looks.js';
export { FACES, lookOf };

/** The light behind them, that light bright enough to write their name in, and what they look like. */
const LOOKS = [
  ['#ff2fb0', '#ff94d6', 'long hair'], ['#3dff58', '#82f393', 'a cap'], ['#ff2a36', '#ff9096', 'a turban and a beard'], ['#ff6a1c', '#ffae80', 'short curls'],
  ['#a05cff', '#c9a6ff', 'big curls'], ['#3d74ff', '#97b5ff', 'a bob and glasses'], ['#fff0dc', '#ffffff', 'headphones'], ['#1fcbff', '#86e2ff', 'a bun'],
];
export const faceName = f => `${['Pink', 'Green', 'Red', 'Orange', 'Violet', 'Blue', 'White', 'Light blue'][FACES.indexOf(f)] || ''}, ${LOOKS[FACES.indexOf(f)]?.[2] || ''}`;
export const hueOf = str => { let h = 7; for (const c of String(str)) h = (h * 31 + c.codePointAt(0)) % 3600; return h % 360; };
export const colourOf = u => LOOKS[lookOf(u)][0];
export const figureOf = u => `/stage/figure-${lookOf(u) + 1}.webp`;
export const portraitOf = u => `/stage/portrait-${lookOf(u) + 1}.webp`;

/** A small round picture of somebody: their photo, or their figure. */
export function face(u, size = 32) {
  let e;
  if (!u.photo && !u.face && !u.pid && (!u.name || u.name === '?')) e = el('span', 'face blank', icon('person', 's'));
  else {
    e = el('img', 'face');
    e.alt = ''; e.decoding = 'async'; e.draggable = false;
    if (u.photo) { e.referrerPolicy = 'no-referrer'; e.onerror = () => { e.onerror = null; e.src = `/stage/face-${lookOf(u) + 1}.webp`; }; }
    e.src = u.photo || `/stage/face-${lookOf(u) + 1}.webp`;
  }
  e.style.setProperty('--fc', colourOf(u));
  if (size !== 32) e.style.width = e.style.height = `${size}px`;
  e.setAttribute('aria-hidden', 'true');
  return e;
}
/** A steady text colour for someone's name. */
export const nameColor = u => LOOKS[lookOf(u)][1];

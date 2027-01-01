// How people look: a figure in front of a light of their own. Eight figures, each with a colour (shared/looks.js). On your own
// device you're always the bone one, as on the first screen; your friends see you in the light you picked.
import { el, icon } from './dom.js';
import { HEARTS as FACES, lookOf } from '../../shared/looks.js';
import { S } from '../core/state.js';
export { FACES, lookOf };

export const BONE = '#f3e7cf';
/** The light behind them, that light bright enough to write their name in, and what they look like. */
const LOOKS = [
  ['#ff4fa3', '#ff9ccb', 'long hair'], ['#39e37a', '#86ecad', 'a cap'], ['#e23b3b', '#ff9b95', 'a turban and a beard'], ['#ff8a3d', '#ffb587', 'short curls'],
  ['#9b5cff', '#c8a9ff', 'big curls'], ['#4a7dff', '#a1bbff', 'a bob and glasses'], ['#ffcf5c', '#ffdf96', 'headphones'], ['#3cc8ff', '#96e2ff', 'a bun'],
];
export const faceName = f => `${['Pink', 'Green', 'Red', 'Orange', 'Violet', 'Blue', 'Gold', 'Light blue'][FACES.indexOf(f)] || ''}, ${LOOKS[FACES.indexOf(f)]?.[2] || ''}`;
/** A colour for a name, as a place on the colour wheel: always the same one. From mint over blue and violet to pink and red; olive and brown look like a fault. */
export const hueOf = str => { let h = 7; for (const c of String(str)) h = (h * 31 + c.codePointAt(0)) % 3600; return Math.round(150 + (h % 360) * 0.65) % 360; };
/** A second colour that goes with it, on the side where the fine ones are. */
export const besideHue = (h, by = 45) => (h > 315 || h < 40 ? h - by : h + by);
/** The light somebody picked: what everybody else sees. */
export const colourOf = u => LOOKS[lookOf(u)][0];
/** The light they have here: yours is bone. */
export const lightFor = (u, mine) => (mine ? BONE : colourOf(u));
const isMe = u => !!u.me || (!!u.pid && u.pid === S.myPid);

/** A small round picture of somebody: their photo, or their figure. */
export function face(u, size = 32) {
  let e;
  if (!u.photo && !u.face && !u.pid && (!u.name || u.name === '?')) e = el('span', 'face blank', icon('person', 's'));
  else {
    const figure = `/stage/round-${isMe(u) ? 'me-' : ''}${lookOf(u) + 1}.webp`;
    e = el('img', 'face');
    e.alt = ''; e.decoding = 'async'; e.draggable = false;
    if (u.photo) { e.referrerPolicy = 'no-referrer'; e.onerror = () => { e.onerror = null; e.src = figure; }; }
    e.src = u.photo || figure;
  }
  e.style.setProperty('--fc', lightFor(u, isMe(u)));
  if (size !== 32) e.style.width = e.style.height = `${size}px`;
  e.setAttribute('aria-hidden', 'true');
  return e;
}
/** A steady text colour for someone's name. */
export const nameColor = u => (isMe(u) ? BONE : LOOKS[lookOf(u)][1]);

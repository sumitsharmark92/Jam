// How people look: a figure in front of their own light. Eight figures, each with a colour. Someone's choice travels as
// the heart of that colour ('💜'), which every version of the server and the database already accepts. Whoever hasn't
// chosen gets one by who they are, so it's the same on everybody's screen.
import { el, icon } from './dom.js';

/** heart, the light behind them, and that light bright enough to write their name in. */
const LOOKS = [
  ['💗', '#ff2fb0', '#ff94d6', 'long hair'], ['💚', '#3dff58', '#82f393', 'a cap'], ['❤️', '#ff2a36', '#ff9096', 'a turban and a beard'], ['🧡', '#ff6a1c', '#ffae80', 'short curls'],
  ['💜', '#a05cff', '#c9a6ff', 'big curls'], ['💙', '#3d74ff', '#97b5ff', 'a bob and glasses'], ['🤍', '#fff0dc', '#ffffff', 'headphones'], ['🩵', '#1fcbff', '#86e2ff', 'a bun'],
];
export const FACES = LOOKS.map(l => l[0]);
export const faceName = f => `${['Pink', 'Green', 'Red', 'Orange', 'Violet', 'Blue', 'White', 'Light blue'][FACES.indexOf(f)] || ''}, ${LOOKS[FACES.indexOf(f)]?.[3] || ''}`;
export const hueOf = str => { let h = 7; for (const c of String(str)) h = (h * 31 + c.codePointAt(0)) % 3600; return h % 360; };
const pick = str => { let h = 17; for (const c of String(str)) h = (h * 37 + c.codePointAt(0)) % 65521; return h % LOOKS.length; };
/** Which of the eight somebody is, 0 to 7. */
export const lookOf = u => { const n = FACES.indexOf(u?.face); return n >= 0 ? n : pick(u?.face || u?.pid || u?.name || ''); };
export const colourOf = u => LOOKS[lookOf(u)][1];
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
export const nameColor = u => LOOKS[lookOf(u)][2];

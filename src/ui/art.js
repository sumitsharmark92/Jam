// Covers, and the colour a cover gives to the app.
import { el } from './dom.js';
import { besideHue, hueOf } from './faces.js';
import { loadPicture } from '../utils/pictures.js';
import { fromHue, lamps, lightOf, strongest } from './light.js';

/** A square cover. Without a picture (or if it fails to load) it shows initials on a colour of its own. */
export function cover(item, { big = false, small = false, lazy = true } = {}) {
  const c = el('span', 'cover');
  paintCover(c, item, { big, small, lazy });
  return c;
}
const initials = t => { const w = String(t || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/); return ((w[0]?.[0] || '♪') + (w[1]?.[0] || '')).toUpperCase(); };
export function paintCover(c, item, { big = false, small = false, lazy = true } = {}) {
  let src = (big && item?.artBig) || item?.art || '';
  if (small && item?.src === 'audius') src = src.replace('/480x480.', '/150x150.'); // enough for a list, and a tenth of the data
  const key = `${src}|${item?.title}`;
  if (c.dataset.key === key) return;
  c.dataset.key = key;
  c.style.setProperty('--ch', hueOf(item?.author || item?.title || ''));
  c.setAttribute('aria-hidden', 'true');
  c.replaceChildren(el('span', 'initials', item?.hidden ? '?' : initials(item?.title)));
  if (!src) return;
  const img = el('img');
  img.alt = ''; img.decoding = 'async'; img.draggable = false;
  if (lazy) img.loading = 'lazy';
  c.append(img);
  loadPicture(img, src, () => img.remove());
}

// ---------- colour ----------
const known = new Map(); // picture address -> { h, c, a, b }: its hue and strength, and the two lights it throws
const byHue = (h, c, next = besideHue(h) - h) => ({ h, c, a: fromHue(0.72, 0.17, h), b: fromHue(0.7, 0.17, h + next) });
const THEMES = { marigold: byHue(78, 0.14, -32), rose: byHue(5, 0.15, -40), ocean: byHue(228, 0.12, -40), forest: byHue(155, 0.13, 40) };
const HOUSE = { h: 262, c: 0.13, a: '#6f8dff', b: '#c25cff' }; // when nothing plays
/** The two lights of a room's own colour, or null for 'auto'. */
export const themeLight = theme => THEMES[theme] && [THEMES[theme].a, THEMES[theme].b, THEMES[theme].a];
/** The light of something without a picture: always the same for the same name. */
export const ownLight = item => byHue(hueOf(item?.author || item?.title || ''), 0.12);
let asked = '';
function apply({ h, c, a, b }) {
  const css = document.documentElement.style; // the colours in base.css are worked out there
  const now = Number(css.getPropertyValue('--h')) || 262;
  // Turn the short way round the colour wheel.
  let to = h;
  while (to - now > 180) to -= 360;
  while (to - now < -180) to += 360;
  css.setProperty('--h', String(Math.round(to)));
  css.setProperty('--c', String(c.toFixed(3)));
  css.setProperty('--a', a);
  css.setProperty('--b', b);
}
/** The colours of a picture, worked out once. Null when its host doesn't share pixels, or it doesn't load. */
export function coloursOf(src) {
  if (known.has(src)) return Promise.resolve(known.get(src));
  return new Promise(done => {
    const img = new Image(), end = v => { known.set(src, v); done(v); };
    img.crossOrigin = 'anonymous';
    img.onload = () => { try { const [h, c] = strongest(img) || [262, 0.02], [a, b] = lamps(lightOf(img)); end({ h, c, a, b }); } catch { end(null); } };
    loadPicture(img, src, () => end(null));
  });
}
/** Colours the app after a song's cover, or after the room's chosen colour. */
export function tint(item, theme = 'auto') {
  const look = THEMES[theme] || (!item || item.hidden ? HOUSE : !item.art ? ownLight(item) : null);
  if (look) { asked = ''; return apply(look); }
  const src = item.art, now = known.get(src);
  if (now) { asked = src; return apply(now); }
  if (asked === src) return;
  asked = src;
  coloursOf(src).then(v => { if (asked === src) apply(v || ownLight(item)); });
}
/** Lights a card with the two lights of what's playing there. */
export function lightUp(node, item) {
  const set = v => { node.style.setProperty('--a', v.a); node.style.setProperty('--b', v.b); };
  set(known.get(item?.art) || ownLight(item));
  if (item?.art && !known.has(item.art)) coloursOf(item.art).then(v => v && set(v));
}

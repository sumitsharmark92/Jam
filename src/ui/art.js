// Covers, and the colour a cover gives to the app.
import { el } from './dom.js';
import { hueOf } from './faces.js';
import { loadPicture } from '../utils/pictures.js';
import { nearly } from '../core/near.js';
import { fromHue, strongest } from './light.js';

const near = nearly({ margin: '600px' }); // (not the browser's own loading="lazy": that's watching too, see core/near.js)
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
  const letters = el('span', 'initials');
  letters.dataset.say = item?.hidden ? '?' : initials(item?.title); // (they're a picture, not words: the style sheet writes them)
  c.replaceChildren(letters);
  if (!src) return;
  const img = el('img');
  img.alt = ''; img.decoding = 'async'; img.draggable = false;
  c.append(img);
  const load = () => loadPicture(img, src, () => img.remove());
  if (lazy) near(img, load); else load();
}

// ---------- colour ----------
const known = new Map(); // picture address -> its colour: [hue, strength], or null when it has none
const OWN = '#ff4d2e'; // our own record's (ui/ground.css), when nothing plays or a sleeve has no colour
const THEMES = { marigold: [78, 0.14], rose: [5, 0.15], ocean: [228, 0.12], forest: [155, 0.13] };
/** As light as our own, whatever the sleeve looks like, so that it always reads well on the dark. */
const living = c => (c ? fromHue(0.68, Math.max(0.13, c[1] * 1.3), c[0]) : OWN);
let asked = '';
const wear = c => document.documentElement.style.setProperty('--live', living(c));
/** The colour of a picture, worked out once. Null when it has none, its host doesn't share pixels, or it doesn't load. */
function colourIn(src) {
  if (known.has(src)) return Promise.resolve(known.get(src));
  return new Promise(done => {
    const img = new Image(), end = v => { known.set(src, v); done(v); };
    img.crossOrigin = 'anonymous';
    img.onload = () => { try { end(strongest(img)); } catch { end(null); } };
    loadPicture(img, src, () => end(null));
  });
}
/** The one living colour of the app: the song's, or the one the room has chosen. */
export function tint(item, theme = 'auto') {
  const src = (!THEMES[theme] && item && !item.hidden && item.art) || '';
  asked = src;
  if (!src) return wear(THEMES[theme] || (item && !item.hidden ? [hueOf(item.author || item.title || ''), 0.12] : null));
  if (known.has(src)) return wear(known.get(src));
  colourIn(src).then(v => { if (asked === src) wear(v); });
}

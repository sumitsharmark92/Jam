// Covers, and the colour a cover gives to the app.
import { el } from './dom.js';
import { besideHue, hueOf } from './faces.js';
import { loadPicture } from '../utils/pictures.js';
import { fromHue, lamps, lightOf } from './light.js';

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
    img.onload = () => { try { const [h, c] = dominant(img) || [262, 0.02], [a, b] = lamps(lightOf(img)); end({ h, c, a, b }); } catch { end(null); } };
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
/** The most present strong colour, as OKLCH hue and chroma. Null for black-and-white covers. */
function dominant(img) {
  const n = 28, cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const x = cv.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, n, n);
  const d = x.getImageData(0, 0, n, n).data;
  const bins = Array.from({ length: 24 }, () => ({ w: 0, a: 0, b: 0 }));
  const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  for (let i = 0; i < d.length; i += 4) {
    const r = lin(d[i]), g = lin(d[i + 1]), b = lin(d[i + 2]);
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
    const L = 0.2105 * l + 0.7936 * m - 0.0041 * s, A = 1.978 * l - 2.4286 * m + 0.4506 * s, B = 0.0259 * l + 0.7828 * m - 0.8087 * s;
    const C = Math.hypot(A, B);
    if (L < 0.18 || L > 0.96 || C < 0.03) continue;
    const bin = bins[Math.floor((((Math.atan2(B, A) * 180) / Math.PI + 360) % 360) / 15)];
    const w = C * C * (L > 0.35 ? 1.5 : 1);
    bin.w += w; bin.a += A * w; bin.b += B * w;
  }
  const best = bins.reduce((x1, y) => (y.w > x1.w ? y : x1));
  if (best.w < 0.02) return null;
  const a = best.a / best.w, b = best.b / best.w;
  return [((Math.atan2(b, a) * 180) / Math.PI + 360) % 360, Math.min(0.16, Math.max(0.06, Math.hypot(a, b) * 0.95))];
}

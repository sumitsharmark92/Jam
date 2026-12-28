// A song's cover and the light it throws. The picture is fetched once; two small, soft copies of it are made by drawing it
// shifted over itself, which also works for pictures whose dots the browser won't show us. After that the browser only has to
// stretch and move them, so a slow phone keeps up.
import './glow.css';
import { el } from './dom.js';
import { calm } from './effects.js';
import { besideHue, hueOf } from './faces.js';
import { fromHue } from './light.js';
import { loadPicture } from '../utils/pictures.js';

const sheet = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw?.(c.getContext('2d'), w, h); return c; };
const wide = p => p.naturalWidth || p.width, tall = p => p.naturalHeight || p.height;

/** A small copy of a picture, w by h, blurred over r of its own dots. It fills the whole copy, whatever the picture's shape.
 *  For a film, give { width, height, el }: its own size says how large it's shown, not how large it is. */
export function soften(picture, w, h, r, passes = 2) {
  let a = sheet(w, h, x => { const k = Math.max(w / wide(picture), h / tall(picture)), pw = wide(picture) * k, ph = tall(picture) * k; x.imageSmoothingQuality = 'high'; x.drawImage(picture.el || picture, (w - pw) / 2, (h - ph) / 2, pw, ph); }), b = sheet(w, h);
  for (let p = 0; p < passes; p++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const x = b.getContext('2d');
    x.globalAlpha = 1; x.drawImage(a, 0, 0);
    for (let i = 1, n = 2; i <= r; i++) for (const s of [i, -i]) { x.globalAlpha = 1 / n++; x.drawImage(a, s * dx, s * dy); }
    [a, b] = [b, a];
  }
  return a;
}
/** What the light is like: warm colours need a darker ground under words, or it turns brown; a bright sky needs a darker bar on top. */
function look(wash) {
  let d;
  try { d = wash.getContext('2d').getImageData(0, 0, wash.width, wash.height).data; } catch { return { deep: 0.7, veil: 0.66, top: '' }; } // not ours to read: play it safe
  const mean = to => { const c = [0, 0, 0]; for (let i = 0; i < to; i += 4) for (let k = 0; k < 3; k++) c[k] += (d[i + k] * 4) / to; return c; }, light = ([r, g, b]) => (0.3 * r + 0.59 * g + 0.11 * b) / 255;
  const all = mean(d.length), sky = mean(wash.width * 4 * 5), veil = Math.min(0.82, 0.5 + light(sky) * 0.4);
  return { deep: Math.min(0.86, (all[0] > all[1] && all[0] > all[2] * 1.25 ? 0.84 : 0.42) + Math.max(0, light(all) - 0.45) * 0.7), veil, top: `rgb(${sky.map(v => Math.round(v * (1 - veil))).join(' ')})` };
}
const lit = (picture, from = picture) => { const wash = soften(from, 24, 48, 4); return { picture, edge: soften(from, 96, 108, 5), wash, ...look(wash) }; };

/** A song without a picture: its first letters, large, in a light of its own. `bare`: only the light. */
export const letters = (item, bare = false) => sheet(720, 720, (x, w) => {
  const h = hueOf(item?.author || item?.title || ''), lamp = (cx, cy, r, c) => { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, c); g.addColorStop(1, 'transparent'); x.fillStyle = g; x.fillRect(0, 0, w, w); };
  x.fillStyle = fromHue(0.3, 0.12, h); x.fillRect(0, 0, w, w);
  lamp(w * 0.1, 0, w * 0.95, fromHue(0.68, 0.19, h)); lamp(w, w * 0.75, w * 0.8, fromHue(0.56, 0.2, besideHue(h, 60))); lamp(w * 0.85, 0, w * 0.5, fromHue(0.5, 0.17, besideHue(h, 95)));
  if (bare) return;
  const first = String(item?.title || '♪').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(t => t[0] || '').join('').toUpperCase() || '♪';
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
  try { x.fontStretch = 'expanded'; x.letterSpacing = '-14px'; } catch { /* older browsers: the normal width */ }
  x.font = `800 ${first.length > 1 ? 330 : 420}px Archivo, Anek, sans-serif`; x.fillText(first, w / 2 - 7, w * 0.4);
});

const load = (src, share) => new Promise((done, no) => { const i = new Image(); if (share) i.crossOrigin = 'anonymous'; i.alt = ''; i.draggable = false; i.onload = () => done(i); loadPicture(i, src, () => no(new Error('no picture'))); });
const known = new Map(); // a song's picture -> { picture, edge, wash, deep, veil }, for the last few songs
export const glowKey = item => item.artBig || item.art || `:${item.author || ''}${item.title || ''}`;
/** The cover of a song, ready to hang up: the picture itself, its soft copies, and how dark the page has to be under it. */
export function glowOf(item) {
  const key = glowKey(item);
  if (!known.has(key)) {
    const made = make(item);
    known.set(key, made);
    made.then(g => { if (g.missing) known.delete(key); }); // it may work the next time
    if (known.size > 7) known.delete(known.keys().next().value);
  }
  return known.get(key);
}
async function make(item) {
  for (const src of new Set([item.artBig, item.art].filter(Boolean))) for (const share of [true, false]) {
    try { return lit(await load(src, share)); } catch { /* not this way, or not this picture */ }
  }
  await document.fonts?.load('800 40px Archivo').catch(() => {});
  return { ...lit(letters(item), letters(item, true)), missing: !!(item.artBig || item.art) }; // blurred letters would look like a fault
}
/** Another copy, for a second place on the page. */
export function copyOf(node) {
  if (node.tagName === 'IMG') { const i = node.cloneNode(); i.removeAttribute('class'); return i; }
  return sheet(node.width, node.height, x => x.drawImage(node, 0, 0));
}

const clear = c => (c[0] === '#' ? `${c}00` : c.replace(')', ' / 0)')); // the same colour, see-through
/** A room where nothing plays shines in its people's own colours, one soft lamp for each. */
export function lampLight(colours) {
  const list = colours.length ? colours.slice(0, 8) : ['#2f6bff', '#ff2fb0'], n = Math.max(2, list.length);
  const wash = sheet(24, 48, (x, w, h) => {
    x.fillStyle = '#0c1030'; x.fillRect(0, 0, w, h);
    x.globalAlpha = Math.max(0.5, 0.95 - n * 0.05);
    for (let i = 0; i < n; i++) {
      const c = list[i % list.length], cx = ((i + 0.5) / n) * w, cy = h * [0.12, 0.42, 0.24, 0.5][i % 4], g = x.createRadialGradient(cx, cy, 0, cx, cy, 15);
      g.addColorStop(0, c); g.addColorStop(1, clear(c)); x.fillStyle = g; x.fillRect(0, 0, w, h);
    }
  });
  return { wash: soften(wash, 24, 48, 3), deep: 0.5, veil: 0, top: '' };
}

/**
 * A place where covers hang, one at a time. Each picture melts into its own soft copy (ui/glow.css).
 *   const place = hanger(box)
 *   await place.show(item)   the next one comes in from the side; gives its light (see glowOf), or null when another one came first
 *   place.show(null)         takes the cover away
 *   place.peel(item)         a finger pulls the next one in: { to(0…1), back() }, or null when that's not possible now
 * An invite link's page brings its cover along (server/invite.js). That one stays, and only gets its soft copy.
 */
export function hanger(box) {
  const came = box.querySelector('.pic'); // before this program was here
  let hung = came && { key: '', node: came }, wanted = '', peeled = null; // hung: { key, node }
  const ease = 'cubic-bezier(.2, .9, .25, 1)', still = () => calm() || document.hidden || !box.offsetParent;
  const softly = g => { const edge = copyOf(g.edge); edge.className = 'edge'; return edge; };
  // The picture itself, not a copy: some browsers and some covers would load that all over again.
  const put = (key, g) => { const node = el('span', 'pic', softly(g), g.picture.isConnected ? copyOf(g.picture) : g.picture); box.append(node); return { key, node }; };
  const slide = (node, from, to, ms, end) => { const a = node.animate([from, to], { duration: ms, easing: ease, fill: 'forwards' }); a.onfinish = () => { a.cancel(); end?.(); }; };
  const away = ({ node }, from, to, ms) => (still() ? node.remove() : slide(node, from, to, ms, () => node.remove()));
  const at = x => ({ transform: `translateX(${x}%)`, opacity: 1 });
  return {
    get hanging() { return hung?.key || ''; },
    get empty() { return !hung; },
    async show(item) {
      const key = item ? glowKey(item) : '';
      wanted = key;
      if (!item) { if (hung) away(hung, at(0), { ...at(0), opacity: 0 }, 300); hung = null; return null; }
      const g = await glowOf(item);
      if (wanted !== key) return null;
      if (hung && !hung.key && hung.node.firstChild.complete && hung.node.firstChild.naturalWidth && hung.node.firstChild.src === key.split('#')[0]) {
        const edge = softly(g);
        hung.key = key; hung.node.prepend(edge);
        if (!still()) edge.animate([{ opacity: 0 }, {}], 500);
      }
      if (hung?.key === key) return g;
      const old = hung, pulled = peeled?.key === key && peeled.next ? peeled : null;
      peeled?.next?.node !== pulled?.next?.node && peeled?.next?.node.remove();
      peeled = null;
      if (pulled) { // a finger has already brought it half way
        hung = pulled.next; hung.node.style.transform = ''; old && (old.node.style.transform = '');
        slide(hung.node, at((1 - pulled.k) * 100), at(0), 300);
        if (old) away(old, at(-pulled.k * 100), at(-100), 300);
        return g;
      }
      hung = put(key, g);
      if (old) { old.node.style.transform = ''; if (!still()) slide(hung.node, { ...at(24), opacity: 0 }, at(0), 460); away(old, at(0), { ...at(-24), opacity: 0 }, 460); }
      return g;
    },
    peel(item) {
      if (!hung || peeled || still()) return null;
      const mine = peeled = { key: glowKey(item), k: 0, next: null }, old = hung;
      if (mine.key === old.key) { peeled = null; return null; }
      const move = () => { if (mine.next) { mine.next.node.style.transform = `translateX(${(1 - mine.k) * 100}%)`; old.node.style.transform = `translateX(${-mine.k * 100}%)`; } };
      glowOf(item).then(g => { if (peeled === mine) { mine.next = put(mine.key, g); move(); } });
      return {
        to(k) { if (peeled === mine) { mine.k = k; move(); } },
        back() {
          if (peeled !== mine) return;
          peeled = null; old.node.style.transform = '';
          if (!mine.next) return;
          mine.next.node.style.transform = '';
          slide(old.node, at(-mine.k * 100), at(0), 260); slide(mine.next.node, at((1 - mine.k) * 100), at(100), 260, () => mine.next.node.remove());
        },
      };
    },
  };
}

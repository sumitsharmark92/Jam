// One dancer: a cut-out figure in a person's own colour, with their face on top. Drawn from a handful of shapes,
// so a full floor stays light, and everything moves by transform only.
import { el } from '../../ui/dom.js';
import { face, hueOf } from '../../ui/faces.js';

const NS = 'http://www.w3.org/2000/svg';
const hash = s => { let h = 11; for (const c of String(s)) h = (h * 33 + c.codePointAt(0)) >>> 0; return h; };
const svg = (tag, at, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(at)) e.setAttribute(k, v); e.append(...kids); return e; };
const SHAPES = [ // the top half: a shirt, a long kurta, a dress, a jacket, dungarees
  'M34 62q0-14 14-14h24q14 0 14 14l-3 44H37Z', 'M35 62q0-14 14-14h22q14 0 14 14l5 62H30Z', 'M38 62q0-14 12-14h20q12 0 12 14l14 58H24Z', 'M31 63q0-15 15-15h28q15 0 15 15v39H31Z', 'M36 62q0-14 13-14h22q13 0 13 14l-1 46H37Z',
];
const TRIM = [
  () => [svg('path', { d: 'M36 88h48', class: 'line' })], () => [svg('path', { d: 'M60 50v40', class: 'line' })],
  () => [svg('path', { d: 'M31 98q29 9 58 0', class: 'line' })], () => [svg('path', { d: 'M60 48v54M44 84h8M68 84h8', class: 'line' })],
  () => [svg('path', { d: 'M46 50v26h28V50', class: 'line' }), svg('rect', { x: 50, y: 82, width: 20, height: 12, rx: 3, class: 'line' })],
];
export function dancer(u) {
  const h = hash(u.pid), n = h % SHAPES.length;
  const arm = side => svg('g', { class: `arm ${side}` }, svg('path', { d: side === 'l' ? 'M40 62 22 92' : 'M80 62 98 92' }), svg('circle', { cx: side === 'l' ? 21 : 99, cy: 94, r: 6.5 }));
  const leg = side => svg('g', { class: `leg ${side}` }, svg('path', { d: side === 'l' ? 'M50 104v40' : 'M70 104v40' }), svg('path', { d: side === 'l' ? 'M50 146h-10' : 'M70 146h10', class: 'shoe' }));
  const body = svg('svg', { viewBox: '0 0 120 152', class: 'cut', 'aria-hidden': 'true' }, leg('l'), leg('r'), arm('l'), svg('g', { class: 'trunk' }, svg('path', { d: SHAPES[n], class: 'cloth' }), ...TRIM[n]()), arm('r'));
  const head = el('span', 'head', face(u, 52)), d = el('div', `dancer way${h % 3}`, el('div', 'fig', body, head), el('span', 'who cut', u.name));
  d.style.setProperty('--dh', hueOf(u.pid || u.name));
  d.dataset.pid = u.pid;
  return d;
}
/** Where someone stands until they pick a spot: spread out evenly, the same on every screen. */
export function spot(pid, i) {
  const h = hash(pid) % 97;
  return { x: 8 + ((i * 61.8 + h) % 84), y: 12 + ((i * 38.2 + h * 0.7) % 80) };
}

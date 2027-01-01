import { el } from './dom.js';

export const calm = () => document.body.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A reaction over a film or a reel, where nobody stands it could appear over: with the name of who sent it. It lands, and fades. */
export function floatReaction(layer, emoji, name) {
  if (!layer || calm()) return;
  const f = el('div', 'float', el('span', null, emoji), name ? el('small', null, name) : null);
  f.style.left = `${8 + Math.random() * 78}%`;
  layer.append(f);
  setTimeout(() => f.remove(), 2000);
  while (layer.children.length > 24) layer.firstChild.remove();
}

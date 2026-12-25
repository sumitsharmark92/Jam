import { $, el } from './dom.js';

export const calm = () => document.body.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A reaction that rises over the player, with the name of who sent it. */
export function floatReaction(layer, emoji, name) {
  if (!layer || calm()) return;
  const f = el('div', 'float', el('span', null, emoji), name ? el('small', null, name) : null);
  f.style.left = `${8 + Math.random() * 78}%`;
  f.style.setProperty('--sway', `${(Math.random() * 40 - 20).toFixed(0)}px`);
  layer.append(f);
  setTimeout(() => f.remove(), 2600);
  while (layer.children.length > 24) layer.firstChild.remove();
}
export function celebrate() {
  if (calm()) return;
  const box = $('#confetti');
  for (let i = 0; i < 70; i++) {
    const c = el('i');
    c.style.cssText = `left:${Math.random() * 100}%;background:oklch(80% .15 ${Math.round(Math.random() * 360)});animation-duration:${(1.8 + Math.random() * 1.8).toFixed(2)}s;animation-delay:${(Math.random() * 0.5).toFixed(2)}s`;
    box.append(c);
  }
  setTimeout(() => box.replaceChildren(), 4600);
}

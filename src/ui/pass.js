// The pass in people's hands: it tilts under the pointer and its foil catches the light. And the doors that open.
import './pass.css';
import { el } from './dom.js';
import { calm } from './effects.js';

export function tiltPass(area, pass) {
  const set = (x, y) => { pass.style.setProperty('--ry', `${(x * 13).toFixed(1)}deg`); pass.style.setProperty('--rx', `${(-y * 9).toFixed(1)}deg`); pass.style.setProperty('--foil', `${(50 + x * 55).toFixed(0)}%`); };
  area.addEventListener('pointermove', e => { if (calm() || !pass.offsetParent) return; const r = area.getBoundingClientRect(); set(Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2)), Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2))); });
}
/** Two doors before the whole window, swinging open. They never catch a tap. */
export function openDoors() {
  if (calm() || document.hidden) return;
  const d = el('div', 'doors opening', el('i'), el('i'), el('b'));
  d.setAttribute('aria-hidden', 'true');
  document.body.append(d);
  setTimeout(() => d.remove(), 1500);
}

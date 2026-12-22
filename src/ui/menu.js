// A small accessible menu: arrow keys move, Enter picks, Escape closes and returns focus.
// openMenu(button, [{ label, icon, run, danger }, '-', …])
import { el, icon } from './dom.js';

let current = null;
export function closeMenu({ focus = false } = {}) {
  if (!current) return;
  const { menu, anchor } = current;
  current = null;
  menu.remove();
  anchor.setAttribute('aria-expanded', 'false');
  if (focus) anchor.focus({ preventScroll: true });
}
export function openMenu(anchor, items, { label = '' } = {}) {
  if (current?.anchor === anchor) return closeMenu({ focus: true });
  closeMenu();
  const menu = el('div', 'menu');
  menu.setAttribute('role', 'menu');
  if (label) menu.setAttribute('aria-label', label);
  for (const it of items.filter(Boolean)) {
    if (it === '-') { menu.append(el('hr')); continue; }
    const b = el('button', it.danger ? 'danger' : '', it.icon ? icon(it.icon) : null, it.label);
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.tabIndex = -1;
    b.addEventListener('click', () => { closeMenu({ focus: true }); it.run(); });
    menu.append(b);
  }
  (anchor.closest('dialog[open]') || document.body).append(menu);
  const r = anchor.getBoundingClientRect(), w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w))}px`;
  menu.style.top = `${r.bottom + 6 + h < innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6)}px`;
  anchor.setAttribute('aria-expanded', 'true');
  current = { menu, anchor };
  const buttons = [...menu.querySelectorAll('button')];
  buttons[0]?.focus({ preventScroll: true });
  menu.addEventListener('keydown', e => {
    const i = buttons.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1 + buttons.length, Home: 0, End: buttons.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); buttons[to % buttons.length].focus(); } else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); closeMenu({ focus: true }); }
  });
}
document.addEventListener('pointerdown', e => { if (current && !current.menu.contains(e.target) && !current.anchor.contains(e.target)) closeMenu(); });
window.addEventListener('resize', () => closeMenu());
document.addEventListener('scroll', e => { if (current && !current.menu.contains(e.target)) closeMenu(); }, true);

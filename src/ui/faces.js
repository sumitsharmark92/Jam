// People's round pictures: a photo, an emoji they picked, or their first letter on a colour of their own.
import { el, icon } from './dom.js';

export const hueOf = str => { let h = 7; for (const c of String(str)) h = (h * 31 + c.codePointAt(0)) % 3600; return h % 360; };
export function face(u, size = 32) {
  let e;
  if (u.photo) {
    e = el('img', 'face');
    e.alt = ''; e.referrerPolicy = 'no-referrer'; e.src = u.photo;
    e.onerror = () => e.replaceWith(face({ ...u, photo: '' }, size));
  } else if (!u.face && (!u.name || u.name === '?')) e = el('span', 'face blank', icon('person', 's'));
  else e = el('span', `face${u.face ? ' emoji' : ''}`, u.face || String(u.name).trim()[0].toUpperCase());
  e.style.setProperty('--fh', hueOf(u.pid || u.name));
  if (size !== 32) { e.style.width = e.style.height = `${size}px`; e.style.fontSize = `${(size * (u.face ? 0.56 : 0.45)).toFixed(1)}px`; }
  e.setAttribute('aria-hidden', 'true');
  return e;
}
/** A steady text colour for someone's name. */
export const nameColor = u => `oklch(84% .1 ${hueOf(u.pid || u.name)})`;
export const FACES = ['🦊', '🐼', '🦁', '🐯', '🐸', '🐵', '🦉', '🐧', '🦄', '🐙', '🐢', '🦋', '🦜', '🐳', '🥭', '🌶️', '🍕', '🍉', '☕', '🎧', '🎸', '🥁', '🪩', '⚡', '🌙', '🔥', '👾', '🤖', '👻', '😎', '🥳', '🫶'];

// The first screen: five scenes in one dark room. See front.html for what's in it, clock.js for what moves it, pill.js for the one
// question it asks. The homepage (src/welcome) and the app's own first page (src/features/home) are both this.
import './front.css';
import { still } from './clock.js';
import { $, $$ } from './dom.js';
import { friendOf } from '../../shared/looks.js';
import './room.js';
import './second.js';
import './night.js';
import './air.js';

export { pills } from './pill.js';
export { stop as hush } from './sound.js';
export { again } from './clock.js';

const front = $('#front'), box = $('#f-scenes'), scenes = $$('.f-scene');
const seen = new IntersectionObserver(list => { for (const e of list) if (e.isIntersecting) front.dataset.scene = e.target.id.slice(2); }, { root: box, threshold: 0.55 });
scenes.forEach(s => seen.observe(s));

/** Goes to one of the five, 0 to 4. */
export const toScene = (i, { jump = false } = {}) => box.scrollTo({ top: scenes[Math.min(scenes.length - 1, Math.max(0, i))].offsetTop, behavior: jump || still() ? 'instant' : 'smooth' });
// The scenes scroll in a box of their own, so the keys that turn pages have to be told.
addEventListener('keydown', e => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !front.classList.contains('seen') || document.querySelector('dialog[open]') || e.target.closest?.('input, button, a, [role=menu]')) return;
  const here = Math.round(box.scrollTop / (box.clientHeight || 1)), next = { ArrowDown: here + 1, PageDown: here + 1, ' ': here + (e.shiftKey ? -1 : 1), ArrowUp: here - 1, PageUp: here - 1, Home: 0, End: scenes.length }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  toScene(next);
});
$('.f-wordmark').addEventListener('click', e => { e.preventDefault(); toScene(0); });

/** Which of the eight figures is you (0 to 7): always in bone, and always in the middle. */
export function figure(look) {
  for (const img of $$('.f-who img, .f-phone img')) {
    const src = img.closest('.f-you') ? `/stage/me-${look + 1}.webp` : friendOf(Number(img.getAttribute('src').match(/\d/)[0]), look + 1);
    if (img.getAttribute('src') !== src) img.src = src;
  }
}

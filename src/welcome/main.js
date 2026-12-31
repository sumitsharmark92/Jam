// The homepage (sumit-labs.me): five scenes in one dark room. See welcome.html for what's in it, clock.js for what moves it.
import './welcome.css';
import { run, still } from './clock.js';
import { $, $$ } from './dom.js';
import './room.js';
import './second.js';
import './night.js';
import './air.js';
import './form.js';

const box = $('#scenes'), scenes = $$('.scene');
const seen = new IntersectionObserver(list => { for (const e of list) if (e.isIntersecting) document.body.dataset.scene = e.target.id; }, { root: box, threshold: 0.55 });
scenes.forEach(s => seen.observe(s));

// The scenes scroll in a box of their own, so the keys that turn pages have to be told.
const to = i => scenes[Math.min(scenes.length - 1, Math.max(0, i))].scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth' });
addEventListener('keydown', e => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.('input, button, a')) return;
  const here = Math.round(box.scrollTop / box.clientHeight), next = { ArrowDown: here + 1, PageDown: here + 1, ' ': here + (e.shiftKey ? -1 : 1), ArrowUp: here - 1, PageUp: here - 1, Home: 0, End: scenes.length }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  to(next);
});
$('.wordmark').addEventListener('click', e => { e.preventDefault(); to(0); });
run();

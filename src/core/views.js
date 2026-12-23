// Moving around the app: Home, Search, Library and Room, plus the phone's bottom sheet.
// The phone's back button steps back through these instead of leaving the site.
// Sends: view:change (name), view:back (the state we stepped back to, in the same view), sheet:change (open or not)
import { $, $$ } from '../ui/dom.js';
import { emit } from './bus.js';

export const phone = matchMedia('(max-width: 899px)');
const VIEWS = ['home', 'search', 'library', 'room', 'history', 'admin'], UNDER = { history: 'library', admin: 'home' }; // which tab those belong to
const scroll = {};
let view = 'home', sheet = false;
export const currentView = () => view;
export const sheetOpen = () => sheet;

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('calm');
/** Changes the page while the cover glides from its old place to its new one (mini player to room and back).
 *  Done by hand because the browser's own page transitions ignore taps until they finish. */
function morph(change) {
  const hero = () => $$('[data-hero]').find(e => e.offsetParent && e.offsetWidth);
  const from = calm() || document.hidden ? null : hero()?.getBoundingClientRect();
  change();
  if (!from) return;
  $('#view').animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
  const to = hero(), r = to?.getBoundingClientRect();
  if (!r?.width || (Math.abs(r.x - from.x) < 2 && Math.abs(r.width - from.width) < 2)) return;
  to.animate([{ transformOrigin: '0 0', transform: `translate(${from.x - r.x}px, ${from.y - r.y}px) scale(${from.width / r.width})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2, .8, .2, 1)' });
}

function draw(next, nextSheet) {
  const box = $('#view');
  if (view !== next) scroll[view] = box.scrollTop;
  const changed = view !== next, sheetChanged = sheet !== nextSheet;
  view = next; sheet = nextSheet;
  document.body.dataset.view = view;
  document.body.classList.toggle('sheet', sheet);
  $$('[data-panel-view]').forEach(p => { p.hidden = p.dataset.panelView !== view; });
  $$('[data-go]').forEach(b => { if (b.dataset.go === (UNDER[view] || view)) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (changed) { box.scrollTop = scroll[view] || 0; emit('view:change', view); }
  if (sheetChanged) emit('sheet:change', sheet);
}
export function go(next, { replace = false, focus = false } = {}) {
  if (!VIEWS.includes(next)) return;
  if (next === view && !sheet) { if (next !== 'room') $('#view').scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' }); return; }
  history[replace ? 'replaceState' : 'pushState']({ view: next }, '');
  morph(() => draw(next, false));
  if (focus) $('#view').focus({ preventScroll: true });
}
export function openSheet() {
  if (sheet || view !== 'room' || !phone.matches) return;
  history.pushState({ view, sheet: true }, '');
  draw(view, true);
}
export function closeSheet() {
  if (!sheet) return;
  if (history.state?.sheet) history.back(); else draw(view, false);
}
window.addEventListener('popstate', e => {
  const s = e.state || { view: 'home' };
  const wanted = VIEWS.includes(s.view) ? s.view : 'home';
  const next = wanted === 'room' && !document.body.classList.contains('in-room') ? 'home' : wanted;
  if (next !== view) morph(() => draw(next, !!s.sheet && next === 'room')); else { draw(next, !!s.sheet); emit('view:back', s); }
});
phone.addEventListener('change', () => { if (!phone.matches && sheet) draw(view, false); });
export function startViews() {
  document.addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) { e.preventDefault(); go(b.dataset.go); } });
  history.replaceState({ view: 'home' }, '');
  draw('home', false);
}

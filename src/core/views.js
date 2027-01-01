// Moving around the app. There's no menu: the first page leads into a room, and everything else is one word away from there.
// Search, the library and your past rooms open over the room on a phone, and beside it on a laptop, where the song stays in view.
// The phone's back button, and the Back key in each of these places, step back through them instead of leaving the site.
// Sends: view:change (name), view:back (the state we stepped back to, in the same view), sheet:change (open or not)
import { $, $$ } from '../ui/dom.js';
import { emit } from './bus.js';

export const phone = matchMedia('(max-width: 899px)');
const VIEWS = ['home', 'search', 'library', 'room', 'history', 'admin'], BESIDE = ['search', 'library', 'history'];
const scroll = {}, EASE = 'cubic-bezier(.2, .8, .2, 1)';
let view = 'home', sheet = false;
export const currentView = () => view;
/** Is the room's own panel open (songs, chat, people, more)? It's closed until somebody asks for it. */
export const sheetOpen = () => sheet;
const inRoom = () => document.body.classList.contains('in-room');
const beside = () => inRoom() && !phone.matches && BESIDE.includes(view);
/** Is the room itself on the screen? */
export const roomShown = () => view === 'room' || beside();
/** The part of the page that belongs to a view. Each scrolls by itself. */
export const pageOf = name => $(`[data-panel-view="${name}"]`);

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('calm');
/** Changes the page while the cover glides from its old place to its new one (mini player to room and back).
 *  Done by hand because the browser's own page transitions ignore taps until they finish. */
function morph(change) {
  const still = calm() || document.hidden, hero = () => $$('[data-hero]').find(e => e.offsetParent && e.offsetWidth);
  const from = still ? null : hero()?.getBoundingClientRect(), was = roomShown();
  change();
  if (still) return;
  const stays = was && roomShown(), part = !stays ? $('#view') : view === 'room' ? null : pageOf(view); // (the room that stays doesn't blink)
  part?.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 200, easing: EASE });
  const to = from && hero(), r = to?.getBoundingClientRect();
  if (!r?.width || (Math.abs(r.x - from.x) < 2 && Math.abs(r.width - from.width) < 2)) return;
  to.animate([{ transformOrigin: '0 0', transform: `translate(${from.x - r.x}px, ${from.y - r.y}px) scale(${from.width / r.width})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 200, easing: EASE });
}

/** Shows what belongs on the screen: the view, and beside it the room. */
export function arrange() {
  const body = document.body, shown = roomShown();
  body.dataset.view = view;
  body.classList.toggle('sheet', sheet);
  body.classList.toggle('room-shown', shown);
  body.classList.toggle('beside', beside());
  for (const p of $$('[data-panel-view]')) p.hidden = p.dataset.panelView !== view && !(shown && p.dataset.panelView === 'room');
}
function draw(next, nextSheet) {
  const changed = view !== next, sheetChanged = sheet !== nextSheet;
  if (changed) scroll[view] = pageOf(view).scrollTop;
  view = next; sheet = nextSheet;
  arrange();
  if (changed) { pageOf(view).scrollTop = scroll[view] || 0; emit('view:change', view); }
  if (sheetChanged) emit('sheet:change', sheet);
}
export function go(next, { replace = false, focus = false } = {}) {
  if (!VIEWS.includes(next)) return;
  if (next === view && !sheet) { if (!['room', 'home'].includes(next)) pageOf(next).scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' }); return; }
  history[replace ? 'replaceState' : 'pushState']({ view: next, deep: !replace || !!history.state?.deep }, '');
  morph(() => draw(next, false));
  if (focus) $('#view').focus({ preventScroll: true });
}
/** To where they came from. */
export function back() { if (history.state?.deep) history.back(); else go(inRoom() ? 'room' : 'home', { replace: true }); }
export function openSheet() {
  if (sheet || view !== 'room') return;
  history.pushState({ view, sheet: true, deep: true }, '');
  draw(view, true);
}
export function closeSheet() {
  if (!sheet) return;
  if (history.state?.sheet) history.back(); else draw(view, false);
}
window.addEventListener('popstate', e => {
  const s = e.state || { view: 'home' };
  const wanted = VIEWS.includes(s.view) ? s.view : 'home';
  const next = wanted === 'room' && !inRoom() ? 'home' : wanted;
  if (next !== view) morph(() => draw(next, !!s.sheet && next === 'room')); else { draw(next, !!s.sheet && inRoom()); emit('view:back', s); }
});
phone.addEventListener('change', () => { arrange(); emit('view:change', view); }); // a tablet was turned round
export function startViews() {
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-go], [data-back]');
    if (!b) return;
    e.preventDefault();
    if (b.dataset.go) go(b.dataset.go); else back();
  });
  // On a laptop Escape closes what's open beside the song, the way it closes a dialog.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented || phone.matches || document.querySelector('dialog[open], .menu') || e.target.matches?.('input, textarea, select')) return;
    if (sheet) closeSheet(); else if (beside()) back();
  });
  history.replaceState({ view: 'home' }, '');
  draw('home', false);
}

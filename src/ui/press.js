// Every press counts, and only for what was pressed. In a room something changes all the time. A list drawn anew between pressing
// and letting go takes the click with it: what was pressed is gone (a mouse, and a finger on iPhones), or the finger presses
// whoever stands there now (Android). So: if the same button for the same song or person is there again, it gets the click; another never does.
const BUTTON = 'button, a[href], [role="button"]';
/** What a button does and for whom, whatever the numbers on it say by now. */
const doing = b => [b.tagName, (b.getAttribute('aria-label') || b.textContent).replace(/\d+( votes?)?/g, ''), b.closest('li')?.querySelector('b')?.textContent].join('\n');
let down = null, quiet = 0; // until then, a click of the browser's own is one that nobody meant

addEventListener('pointerdown', e => {
  const b = e.isPrimary && !e.button ? e.target.closest?.(BUTTON) : null;
  quiet = 0;
  down = b && { hit: e.target, b, does: doing(b), x: e.clientX, y: e.clientY };
  if (b && e.pointerType !== 'mouse') e.target.addEventListener('touchend', t => t.timeStamp - e.timeStamp < 500 && up(t.changedTouches[0], 120), { once: true, passive: true }); // a finger's events go to what it touched first, even when that's gone
}, true);
addEventListener('pointerup', e => { if (e.pointerType === 'mouse') up(e, 0); }, true);
addEventListener('pointercancel', () => { down = null; }, true); // it became a swipe

function up({ clientX: x, clientY: y }, ms) {
  const d = down, hush = () => { quiet = Date.now() + 400; };
  down = null;
  if (!d || d.hit.isConnected) return;
  const b = document.elementFromPoint(x, y)?.closest(BUTTON);
  if (!b || Math.hypot(x - d.x, y - d.y) > 10 || (b !== d.b && doing(b) !== d.does)) return hush();
  const late = setTimeout(() => { removeEventListener('click', came, true); hush(); b.click(); }, ms), came = () => clearTimeout(late);
  addEventListener('click', came, { capture: true, once: true }); // the browser found it by itself
}
addEventListener('click', e => { if (e.isTrusted && e.detail && Date.now() < quiet) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);

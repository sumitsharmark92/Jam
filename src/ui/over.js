// A view that fills the whole screen: the dance floor, loud mode, reels, the big screen, a shared screen. As long as one is open, what
// lies under it can't be reached with the Tab key or a screen reader either. Closing it gives the focus back to where it was.
const app = document.querySelector('.app'), open = new Set();
let from = null;

export function covers(view, yes) {
  if (yes === open.has(view)) return;
  if (yes) { if (!open.size) from = document.activeElement; open.add(view); } else open.delete(view);
  app.inert = open.size > 0;
  if (open.size) return;
  // (Not to a field: on a phone the keyboard would come up with it.)
  if (from?.isConnected && !from.matches('input, textarea, body') && document.activeElement === document.body) from.focus({ preventScroll: true });
  from = null;
}

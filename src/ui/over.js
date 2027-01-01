// A view that fills the whole screen: the dance floor, loud mode, reels, the big screen, a shared screen. As long as one is open, what
// lies under it can't be reached with the Tab key or a screen reader either. Closing it gives the focus back to where it was.
const app = document.querySelector('.app'), open = new Set();
let from = null;

export function covers(view, yes) {
  if (yes === open.has(view)) return;
  if (yes) { if (!open.size) from = document.activeElement; open.add(view); } else open.delete(view);
  app.inert = open.size > 0;
  if (open.size) return;
  // (Not to a field: on a phone the keyboard would come up with it. And not when something that can be seen has it already.)
  const now = document.activeElement;
  if (from?.isConnected && !from.matches('input, textarea, body') && (now === document.body || !now?.getClientRects().length)) from.focus({ preventScroll: true });
  from = null;
}

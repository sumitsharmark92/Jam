// At rest. The lights in a room move without waking the page, and that saves a phone's battery a lot. But Chrome keeps an eye on every
// link that could once be seen, also when it was put away long ago, and for that it wakes the whole page for every picture the lights
// make. A link that's taken out and put back in its place while nobody can see it is forgotten. One that still has its place on a closed
// sheet, like those in the chat, goes without its address until the sheet is open again. (See "At rest" in ARCHITECTURE.md.)
// Listens: view:change, sheet:change, tab:change, room:entered, chat:message
import { on } from '../core/bus.js';

const seen = a => a.checkVisibility?.({ visibilityProperty: true, checkVisibilityCSS: true }) ?? a.getClientRects().length > 0; // (the same under its old name)
const back = () => { for (const a of document.querySelectorAll('a[data-to]')) if (seen(a)) { a.href = a.dataset.to; delete a.dataset.to; } };
function letGo() {
  timer = 0; back();
  for (const a of document.querySelectorAll('a[href]')) if (!seen(a)) {
    if (a.getClientRects().length) { a.dataset.to = a.getAttribute('href'); a.removeAttribute('href'); }
    const { parentNode, nextSibling } = a;
    a.remove();
    parentNode.insertBefore(a, nextSibling);
  }
}
let timer = 0;
const soon = () => { back(); timer ||= setTimeout(letGo, 600); }; // once it has slid away
for (const what of ['view:change', 'sheet:change', 'tab:change', 'room:entered', 'chat:message']) on(what, soon);
document.addEventListener('close', soon, true); // a dialog

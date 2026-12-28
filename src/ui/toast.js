import { $, btn } from './dom.js';

let timer, turn = 0;
/** A short message. `action` adds one button: { label, run }. Gives back a way to take this one message away again. */
export function toast(text, { action = null, ms = action ? 6000 : 3400 } = {}) {
  const t = $('#toast'), mine = ++turn;
  t.replaceChildren(text, ...(action ? [btn('', action.label, () => { hide(); action.run(); })] : []));
  // Dialogs sit above the page, so the message moves into the open one.
  const top = $$open();
  if (t.parentElement !== top) top.append(t);
  t.classList.add('show');
  t.onclick = hide; // it may lie over a button
  clearTimeout(timer);
  timer = setTimeout(hide, ms);
  return () => { if (mine === turn) hide(); };
}
const $$open = () => [...document.querySelectorAll('dialog[open]')].pop() || document.body;
function hide() { $('#toast')?.classList.remove('show'); }
document.addEventListener('close', () => { const t = $('#toast'); if (t && t.closest('dialog') && !t.closest('dialog').open) document.body.append(t); }, true);

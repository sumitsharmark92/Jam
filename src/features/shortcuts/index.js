// Keyboard shortcuts. ? shows the list.
import './shortcuts.css';
import { $, dialogSetup } from '../../ui/dom.js';
import { emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { go } from '../../core/views.js';
import { jump, pressSpace, toggleMute } from '../../engine/index.js';
import { showTab } from '../shell/index.js';

dialogSetup($('#keysDialog'));
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  const t = e.target;
  if (t.matches?.('input, textarea, select')) return;
  if (e.key === '/') { e.preventDefault(); go('search'); return $('#searchInput').focus(); }
  if (e.key === '?') return $('#keysDialog').showModal();
  if (!S.roomCode) return;
  const onButton = t.matches?.('button, a, summary, [role="menuitem"]');
  const key = e.key.toLowerCase();
  if (key === ' ' && !onButton) { e.preventDefault(); pressSpace(); }
  else if (key === 'arrowleft' && !t.closest?.('[role="tablist"], [role="radiogroup"]')) jump(-10);
  else if (key === 'arrowright' && !t.closest?.('[role="tablist"], [role="radiogroup"]')) jump(10);
  else if (key === 'n') $('#nextBtn').click();
  else if (key === 'l') $('#likeBtn').click();
  else if (key === 'm') toggleMute();
  else if (key === 'b') emit('big:toggle');
  else if (key === 'c') { e.preventDefault(); showTab('chat'); $('#chatInput').focus(); }
});

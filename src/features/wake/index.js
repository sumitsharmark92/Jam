// The free live server sleeps when nobody listens, and takes up to a minute to wake. Nobody has to sit and wait for it: the page
// stays usable, a song somebody tapped plays already (it doesn't need the live server), and the room opens around it by itself.
// A new room that nobody tapped a song for begins with one as well: the website can look it up while the live server sleeps.
// Sends: live:cancel. Listens: live:song (what they tapped, or a function that finds something), live:waiting, live:over, early:over,
//        room:error
import './wake.css';
import { $, setText } from '../../ui/dom.js';
import { emit, on } from '../../core/bus.js';
import { playEarly, stopEarly } from '../../engine/index.js';

const pill = $('#wakePill');
let song = null;
on('live:song', t => { song = t || null; });
function say(t) {
  setText($('#wakeTitle'), t ? `Playing “${t.title}”` : 'Opening your room');
  setText($('#wakeText'), t ? 'Your room is opening' : 'Up to a minute. Look around');
}
on('live:waiting', async () => {
  const asked = song, find = typeof asked === 'function';
  say(!find && playEarly(asked) ? asked : null);
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(pill); // a dialog lies over everything else
  pill.hidden = false;
  if (!find) return;
  const t = await asked();
  if (song === asked && playEarly(t)) say(t); // (the room may be open by now)
});
on('live:over', answer => { pill.hidden = true; song = null; if (answer !== true) stopEarly(); });
on('early:over', () => say(null)); // the browser doesn't let it sound, or the song doesn't load
on('room:error', stopEarly);
$('#wakeCancel').onclick = () => emit('live:cancel');
document.addEventListener('close', () => { if (pill.closest('dialog') && !pill.closest('dialog').open) document.body.append(pill); }, true);

// The free live server sleeps when nobody listens, and takes up to a minute to wake. Nobody has to sit and wait for it: the page
// stays usable, a song somebody tapped plays already (it doesn't need the live server), and the room opens around it by itself.
// Sends: live:cancel. Listens: live:song (what they tapped), live:waiting, live:over
import './wake.css';
import { $, setText } from '../../ui/dom.js';
import { emit, on } from '../../core/bus.js';
import { playEarly, stopEarly } from '../../engine/index.js';

const pill = $('#wakePill');
let song = null;
on('live:song', t => { song = t || null; });
on('live:waiting', () => {
  const sounds = playEarly(song);
  setText($('#wakeTitle'), sounds ? `Playing “${song.title}”` : 'Opening your room');
  setText($('#wakeText'), sounds ? 'Your room is opening' : 'Up to a minute. Look around');
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(pill); // a dialog lies over everything else
  pill.hidden = false;
});
on('live:over', answer => { pill.hidden = true; song = null; if (answer !== true) stopEarly(); });
$('#wakeCancel').onclick = () => emit('live:cancel');
document.addEventListener('close', () => { if (pill.closest('dialog') && !pill.closest('dialog').open) document.body.append(pill); }, true);

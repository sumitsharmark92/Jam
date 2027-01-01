// Android, once: the music goes on with the phone locked, and there's one setting that keeps Android from stopping it after a while.
// A web page can't open that setting. The OneMeet app can (android/…/BatteryActivity.kt), so there it's a key and not a path to walk.
// Listens: tick, lock:open (from the listening options)
import { $, dialogSetup, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { roomShown } from '../../core/views.js';
import { isPlaying, local, nowPlaying } from '../../engine/index.js';
import { canOpenBattery, openBattery } from '../../utils/android.js';
import { isAndroid } from '../../utils/links.js';
import { playsLocked } from '../../utils/media.js';
import { store } from '../../utils/storage.js';

const AFTER = 12000; // they've seen the room and heard the music first
const BUSY = ['sheet', 'gaming', 'reels-on', 'floor-on', 'loud-on', 'big-on', 'screening', 'asked', 'waiting', 'offline'];
const dialog = dialogSetup($('#lockDialog'));
const browser = [[/SamsungBrowser/, 'Samsung Internet'], [/Firefox/, 'Firefox'], [/EdgA/, 'Edge'], [/OPR/, 'Opera']].find(([name]) => name.test(navigator.userAgent))?.[1] || 'Chrome';

function open() {
  const key = canOpenBattery();
  setText($('#lockHow'), `${browser} plays the music, and Android may stop it to save battery. ${key ? 'On the page that opens, under Battery, choose Unrestricted.' : `In your phone’s settings: Apps, ${browser}, Battery, Unrestricted.`}`);
  $('#lockOpen').hidden = !key;
  $('#lockDone').classList.toggle('primary', !key);
  dialog.showModal();
}
$('#lockOpen').onclick = () => { dialog.close(); openBattery(); };
on('lock:open', open);

/** In the room, with a song on that plays with the phone locked, and nothing else going on. */
const quiet = () => roomShown() && isPlaying() && !local.stopped && !local.remote && playsLocked(nowPlaying())
  && !document.querySelector('dialog[open], .menu') && !BUSY.some(c => document.body.classList.contains(c));
if (isAndroid && store.get('jam:lock') !== '1') {
  let since = 0;
  const stop = on('tick', () => {
    if (!quiet()) { since = 0; return; }
    since ||= performance.now();
    if (performance.now() - since < AFTER) return;
    stop();
    store.set('jam:lock', '1');
    open();
  });
}

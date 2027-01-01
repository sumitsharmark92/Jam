// The first thing that runs, before anything is drawn. A homepage is for somebody who's new. Whoever has been here before, or opens
// the installed app, goes straight on to the app. (Once the app has been opened, its service worker saves them this step: src/sw.js)
import { TAPS_AGAIN } from '../../shared/door.js';

(() => {
  if (location.pathname !== '/') return; // at /welcome everybody can look at this page
  let known = TAPS_AGAIN.test(navigator.userAgent) || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || !!document.querySelector('meta[name="jam-accounts"]').content;
  try { known ||= !!localStorage.getItem('jam:name'); } catch { /* storage is closed here: then nobody is known */ }
  if (!known) return;
  document.documentElement.style.visibility = 'hidden';
  location.replace(`/jam${location.search}${location.hash}`);
})();

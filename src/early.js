// Runs before the first picture, while the program itself is still on its way (on a slow line that takes seconds).
// The page already stands there as it will be: a new visitor's start, a greeting or an invitation. Whatever somebody presses
// in the meantime is kept, and done as soon as the program is here (src/main.js). Its look: ".early" in the features' styles.
import './utils/address.js';
import { hello } from './utils/hello.js';
import { dayParts, starts } from './features/party/when.js';

(() => {
  const root = document.documentElement, get = (where, key) => { try { return window[where].getItem(key); } catch { return null; } }; // (some private windows refuse)
  const code = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const name = get('localStorage', 'jam:name'), back = !!name && code.length === 6 && get('sessionStorage', 'jam:in') === code;
  document.body.removeAttribute('style'); // the styles are here, so the page has a ground of its own (see index.html)
  root.classList.add('early');
  root.classList.toggle('accounts', !!document.querySelector('meta[name="jam-accounts"]').content);
  root.classList.toggle('known', !!name);
  if (name) { root.style.setProperty('--hello', JSON.stringify(hello(name))); root.style.setProperty('--name', JSON.stringify(name)); }
  root.classList.toggle('back', back); // a refresh inside a room: it leads straight back in
  root.classList.toggle('invited', code.length === 6 && !back);

  // Opened as an app on Android, Chrome at first makes the page as tall as the whole screen, and only a moment later as tall as what's
  // left between Android's bars. Until then the lowest strip can't be seen, and that's where the buttons are. So it's kept free.
  const bars = () => root.classList.toggle('behind-bars', /Android/.test(navigator.userAgent) && matchMedia('(display-mode: standalone)').matches && !document.fullscreenElement && innerHeight > innerWidth && innerHeight >= screen.height);
  bars();
  addEventListener('resize', bars);

  // Half a page would jump when its other half comes. So it's shown as soon as all of it has been read.
  root.classList.add('unread');
  document.addEventListener('readystatechange', () => {
    root.classList.remove('unread');
    const cover = document.querySelector('#joinCover img'), at = Number(document.querySelector('#joinDialog').dataset.at);
    if (cover && !cover.complete) { cover.classList.add('coming'); cover.onload = () => cover.classList.remove('coming'); } // it comes in as a whole, or not at all
    if (!at) return; // a party's day and hour, in this phone's own time zone:
    dayParts(at).forEach((text, i) => { document.querySelector('#joinDate').children[i].textContent = text; });
    document.querySelector('#joinLine').textContent = starts(at);
  }, { once: true });

  let pressed = null;
  const keep = e => {
    const b = e.type === 'submit' ? e.submitter || e.target.querySelector('button') : e.target.closest('button, a[data-go]');
    if (!b) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    pressed?.removeAttribute('aria-busy');
    pressed = b;
    b.setAttribute('aria-busy', 'true'); // a light runs through it: "yes, I heard you"
  };
  addEventListener('click', keep, true);
  addEventListener('submit', keep, true);
  /** The program is here. Says what was pressed last. */
  window.early = () => {
    removeEventListener('click', keep, true);
    removeEventListener('submit', keep, true);
    pressed?.removeAttribute('aria-busy');
    root.classList.remove('early', 'back', 'invited');
    delete window.early;
    return pressed;
  };
})();

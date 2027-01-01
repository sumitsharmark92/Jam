// Runs before the first picture, while the program itself is still on its way (on a slow line that takes seconds).
// The page already stands there as it will be: the first screen with somebody's own name in it, or an invitation. Whatever they
// press in the meantime is kept, and done as soon as the program is here (src/main.js). Its look: ".early" in the features' styles.
import './utils/address.js';
import { quietLine } from '../shared/invite.js';
import { friendOf, lookOf } from '../shared/looks.js';
import { dayParts, starts } from './features/party/when.js';
import { fitTitle } from './ui/fit.js';

(() => {
  const root = document.documentElement, get = (where, key) => { try { return window[where].getItem(key); } catch { return null; } }; // (some private windows refuse)
  const code = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const name = get('localStorage', 'jam:name'), back = !!name && code.length === 6 && get('sessionStorage', 'jam:in') === code;
  document.body.removeAttribute('style'); // the styles are here, so the page has a ground of its own (see index.html)
  root.classList.add('early');
  root.classList.toggle('accounts', !!document.querySelector('meta[name="jam-accounts"]').content);
  root.classList.toggle('known', !!name);
  root.classList.toggle('back', back); // a refresh inside a room: it leads straight back in
  // Straight into a room: back in after a refresh, or from the homepage's Start (src/welcome/main.js). The first screen isn't shown
  // on the way there; if the room doesn't come, it is after all (src/features/home/index.js, and here when nobody answers).
  if (back || (name && get('sessionStorage', 'jam:go') === 'start')) { root.classList.add('going'); setTimeout(() => root.classList.remove('going'), 9000); }
  root.classList.toggle('invited', code.length === 6 && !back);

  // The first screen's pill, until src/front/pill.js takes over: Start needs a name, and is Join as soon as there's a code.
  const field = (form, what) => form.querySelector(`[data-is=${what}]`);
  const pill = () => {
    for (const form of document.querySelectorAll('.f-pill')) {
      const b = form.querySelector('button'), join = field(form, 'code').value.trim(), called = field(form, 'name').value.trim(), said = join ? 'Join' : 'Start';
      if (b.textContent !== said) b.textContent = said;
      b.disabled = !join && !called;
      if (form.closest('.f-room')) document.querySelector('.f-room .f-you').classList.toggle('on', !!called);
    }
  };
  const typed = e => { if (e.target.matches?.('.f-pill input')) pill(); };
  addEventListener('input', typed, true);

  // Half a page would jump when its other half comes. So it's shown as soon as all of it has been read.
  root.classList.add('unread');
  document.addEventListener('readystatechange', () => {
    root.classList.remove('unread');
    if (name) for (const input of document.querySelectorAll('.f-pill [data-is=name], #joinNameInput')) input.value ||= name;
    const own = lookOf({ face: get('localStorage', 'jam:face') || '', pid: get('localStorage', 'jam:cid') || '' }) + 1;
    if (name) for (const img of document.querySelectorAll('.f-you img')) img.src = `/stage/me-${own}.webp`;
    if (name) for (const img of document.querySelectorAll(`:is(.f-who, .f-phone) img[src$="who-${own}.webp"]`)) img.src = friendOf(own, own);
    document.querySelector('#joinError').textContent = quietLine(get('localStorage', 'jam:told') === '1');
    pill();
    const fit = () => fitTitle(document.querySelector('#joinName')); // as large as it will be (src/features/join)
    fit(); document.fonts?.ready.then(fit);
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
    b.setAttribute('aria-busy', 'true'); // "yes, I heard you"
  };
  addEventListener('click', keep, true);
  addEventListener('submit', keep, true);
  /** The program is here. Says what was pressed last. */
  window.early = () => {
    removeEventListener('click', keep, true);
    removeEventListener('submit', keep, true);
    removeEventListener('input', typed, true);
    pressed?.removeAttribute('aria-busy');
    root.classList.remove('early', 'back', 'invited');
    delete window.early;
    return pressed;
  };
})();

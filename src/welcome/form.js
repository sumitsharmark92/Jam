// The only interruption: a name. Both pills (the first scene's and the last one's) are the same question, so they share their answers.
// Start needs a name and opens a room; as soon as there's something in the code's field, it's Join and needs the code.
// The name is kept where the app keeps it, so nobody is asked twice, and it's never put in an address.
import { roomCodeIn } from '../utils/links.js';
import { session, store } from '../utils/storage.js';
import { wear } from './cover.js';
import { $, $$ } from './dom.js';

const meta = name => $(`meta[name="${name}"]`)?.content || '', LIVE = meta('jam-live-url');
const forms = $$('.pill').map(form => ({ form, name: $('[data-is=name]', form), code: $('[data-is=code]', form), button: $('button', form), note: $('.note', form.parentElement), quiet: $('.note', form.parentElement).textContent }));
const you = $('.room .you');
let name = '', code = '', about = { code: '' }; // what we know about the room behind a code

const codeOf = v => roomCodeIn(v) || v.toUpperCase().replace(/[^A-Z0-9]/g, '');
function say(text, wrong = false) { for (const f of forms) { f.note.textContent = text || f.quiet; f.note.classList.toggle('wrong', wrong); } }
function show() {
  for (const f of forms) {
    if (f.name.value !== name) f.name.value = name;
    if (f.code.value !== code) f.code.value = code;
    f.button.textContent = code.trim() ? 'Join' : 'Start';
    f.button.disabled = !(code.trim() || name.trim());
  }
  you.classList.toggle('on', !!name.trim()); // your light comes on, and joins the beat
}

let asked = 0;
/** Says which room it is while the code is still being typed. When nobody can be asked, joining works all the same. */
async function look() {
  const c = codeOf(code), turn = ++asked;
  say('');
  if (c.length !== 6) return wear();
  await new Promise(done => { setTimeout(done, 200); });
  if (turn !== asked) return;
  const r = await fetch(`${LIVE}/api/room/${c}`, { signal: AbortSignal.timeout?.(8000) }).then(x => x.json()).catch(() => null);
  if (turn !== asked || !r) return;
  about = { code: c, room: r.room || null };
  wear(r.room?.now?.art);
  if (!about.room) return say('No room has this code. It may have ended.', true);
  const { name: called, now, people } = about.room;
  say(now?.title ? `${called}: ${now.title}` : `${called}: ${people === 1 ? '1 person is' : `${people || 'no'} people are`} inside`);
}

let warm = false;
/** Somebody is typing: they'll go on in a moment. So the app is fetched while they do. */
function ready() {
  if (warm) return;
  warm = true;
  for (const href of meta('jam-next').split(' ').filter(Boolean)) document.head.append(Object.assign(document.createElement('link'), { rel: 'prefetch', href }));
}
// The live server sleeps after a quiet quarter of an hour, and getting up takes it most of a minute. Whoever looks at this page may
// want a room soon, so it's woken now.
if (LIVE) addEventListener('load', () => { fetch(`${LIVE}/healthz`, { mode: 'no-cors' }).catch(() => {}); });

function leave(f, to) {
  f.button.setAttribute('aria-busy', 'true');
  f.button.blur();
  location.replace(to); // so that "back" doesn't lead from the room to this page, but to where they came from
}
function go(f) {
  const called = name.trim().slice(0, 24), c = codeOf(code);
  if (code.trim() && c.length !== 6) { say('Room codes have 6 letters and numbers.', true); return f.code.focus(); }
  if (code.trim() && about.code === c && !about.room) { say('No room has this code. It may have ended.', true); return f.code.focus(); }
  if (!code.trim() && !called) return f.name.focus();
  if (called) store.set('jam:name', called);
  if (code.trim()) {
    if (called) session.set('jam:in', c); // with a name there's nothing left to ask: straight in. Without one, the invitation asks for it
    return leave(f, `/?room=${c}`);
  }
  session.set('jam:go', 'start'); // (src/features/home/index.js)
  leave(f, '/jam');
}

for (const f of forms) {
  f.name.addEventListener('input', () => { name = f.name.value; show(); });
  f.code.addEventListener('input', () => { code = roomCodeIn(f.code.value) || f.code.value; show(); look(); });
  f.form.addEventListener('focusin', ready);
  f.form.addEventListener('submit', e => { e.preventDefault(); go(f); });
}
// Coming back with "back", a browser fills the fields in again by itself.
addEventListener('pageshow', () => { const f = forms.find(x => x.name.value || x.code.value); if (f) { name = f.name.value; code = f.code.value; show(); } for (const x of forms) x.button.removeAttribute('aria-busy'); });

// An iPhone lays its keyboard over the page instead of making room for it. So the pill is lifted by as much as it covers.
const view = window.visualViewport;
const lift = () => document.documentElement.style.setProperty('--keys', `${forms[0].form.contains(document.activeElement) && view.scale < 1.01 ? Math.max(0, Math.round(innerHeight - view.height - view.offsetTop)) : 0}px`);
if (view) { for (const what of ['resize', 'scroll']) view.addEventListener(what, lift); addEventListener('focusout', () => setTimeout(lift, 50)); }

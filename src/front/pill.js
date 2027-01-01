// The only interruption: a name. Both pills (the first scene's and the last one's) are the same question, so they share their answers.
// Start needs a name and opens a room; as soon as there's something in the code's field, it's Join and needs the code.
// What Start and Join really do is said by whoever shows this screen: the homepage goes on to the app (src/welcome/main.js), the app
// does it on the spot (src/features/home/index.js).
import { roomCodeIn } from '../utils/links.js';
import { fromIcon, safariLine } from './icon.js';
import { $, $$ } from './dom.js';

/** The code in whatever was typed or pasted: the bare six letters, or a whole invite link. */
const codeOf = v => roomCodeIn(v) || v.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * start(name), join(code, name): what the key does. wear(art): the song's cover in the room behind a code, or nothing. touched():
 * somebody has begun to fill it in. live: where the rooms are, when that's another address.
 */
export function pills({ live = '', start, join, wear = () => {}, touched = () => {} }) {
  const forms = $$('.f-pill').map(form => ({ form, name: $('[data-is=name]', form), code: $('[data-is=code]', form), button: $('button', form), note: $('.f-note', form.parentElement), quiet: $('.f-note', form.parentElement).textContent }));
  const you = $('.f-room .f-you');
  let name = '', code = '', about = { code: '' }, asked = 0; // about: what we know about the room behind a code

  /** A line under the pill. `key`: [what it says, what it does]. Without words it's the quiet one again. */
  function say(text = '', { wrong = false, key = null } = {}) {
    for (const f of forms) {
      if (text || !fromIcon) f.note.textContent = text || f.quiet; else f.note.replaceChildren(safariLine(say));
      f.note.classList.toggle('wrong', wrong);
      if (!key) continue;
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: key[0] });
      b.addEventListener('click', key[1]);
      f.note.append(' ', b);
    }
  }
  function show() {
    for (const f of forms) {
      if (f.name.value !== name) f.name.value = name;
      if (f.code.value !== code) f.code.value = code;
      f.button.textContent = code.trim() ? 'Join' : 'Start';
      f.button.disabled = !(code.trim() || name.trim());
    }
    you.classList.toggle('on', !!name.trim()); // your light comes on, and joins the beat
  }
  const gone = () => say('No room has this code. It may have ended.', { wrong: true });

  /** Says which room it is while the code is still being typed. When nobody can be asked, joining works all the same. */
  async function look() {
    const c = codeOf(code), turn = ++asked;
    say();
    if (c.length !== 6) return wear();
    await new Promise(done => { setTimeout(done, 200); });
    if (turn !== asked) return;
    const r = await fetch(`${live}/api/room/${c}`, { signal: AbortSignal.timeout?.(8000) }).then(x => x.json()).catch(() => null);
    if (turn !== asked || !r) return;
    about = { code: c, room: r.room || null };
    wear(r.room?.now?.art);
    if (!about.room) return gone();
    const { name: called, now, people } = about.room;
    say(now?.title ? `${called}: ${now.title}` : `${called}: ${people === 1 ? '1 person is' : `${people || 'no'} people are`} inside`);
  }

  const busy = on => { for (const f of forms) if (on) f.button.setAttribute('aria-busy', 'true'); else f.button.removeAttribute('aria-busy'); };
  function go(f) {
    const called = name.trim().slice(0, 24), c = codeOf(code);
    if (f.button.hasAttribute('aria-busy')) return;
    if (code.trim()) {
      if (c.length !== 6) { say('Room codes have 6 letters and numbers.', { wrong: true }); return f.code.focus(); }
      if (about.code === c && !about.room) { gone(); return f.code.focus(); }
      busy(true);
      f.button.blur();
      return join(c, called);
    }
    if (!called) return f.name.focus();
    busy(true);
    f.button.blur();
    start(called);
  }

  for (const f of forms) {
    f.name.addEventListener('input', () => { name = f.name.value; show(); });
    f.code.addEventListener('input', () => { code = roomCodeIn(f.code.value) || f.code.value; show(); look(); });
    f.form.addEventListener('focusin', touched, { once: true });
    f.form.addEventListener('submit', e => { e.preventDefault(); go(f); });
  }
  // What a browser has filled in by itself, or somebody typed while this program was still on its way.
  const refill = () => { const f = forms.find(x => x.name.value || x.code.value); if (f) { name = f.name.value; code = f.code.value; } show(); if (code) look(); };
  addEventListener('pageshow', e => { if (e.persisted) busy(false); refill(); });
  say();
  refill();

  // An iPhone lays its keyboard over the page instead of making room for it. So the pill is lifted by as much as it covers.
  const view = window.visualViewport, css = document.documentElement.style;
  const lift = () => css.setProperty('--keys', `${forms[0].form.contains(document.activeElement) && view.scale < 1.01 ? Math.max(0, Math.round(innerHeight - view.height - view.offsetTop)) : 0}px`);
  if (view) { for (const what of ['resize', 'scroll']) view.addEventListener(what, lift); addEventListener('focusout', () => setTimeout(lift, 50)); }

  return {
    say, busy,
    name: () => name.trim().slice(0, 24),
    /** Puts a name in, or takes the code away. */
    fill(answers) { if ('name' in answers) name = answers.name; if ('code' in answers) { code = answers.code; asked++; say(); wear(); } show(); },
  };
}

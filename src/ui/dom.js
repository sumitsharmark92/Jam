// Small DOM helpers used everywhere. Text always goes in as text, never as HTML.
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = s => [...document.querySelectorAll(s)];

/** el('div', 'song on', child, 'text', …) */
export const el = (tag, cls, ...kids) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids) if (k != null && k !== false) e.append(k);
  return e;
};
/** An icon from ui/icons.html. */
export const icon = (name, cls = '') => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('class', `i ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', `#i-${name}`);
  s.append(u);
  return s;
};
export const setIcon = (button, name) => {
  const u = button.querySelector('use');
  if (u && u.getAttribute('href') !== `#i-${name}`) u.setAttribute('href', `#i-${name}`);
};
export const btn = (cls, label, onClick, { icon: ic, aria, small } = {}) => {
  const b = el('button', cls);
  b.type = 'button';
  if (ic) b.append(icon(ic, small ? 's' : ''));
  if (label) b.append(label);
  if (aria) { b.setAttribute('aria-label', aria); if (!label) b.title = aria; }
  if (onClick) b.addEventListener('click', onClick);
  return b;
};
export const setText = (node, text) => { if (node && node.textContent !== text) node.textContent = text; };
/** A dialog with a title, a close button and a body. Closes on Escape, the button and a tap outside. */
export function dialogSetup(d) {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  return d;
}
/** Yes or no, in our own words. Resolves true only for yes. With `other`, a third way: then it can also resolve 'other'. */
export function confirmDialog({ title, text = '', yes = 'Yes', no = 'Cancel', other = '', danger = false }) {
  return new Promise(done => {
    const d = el('dialog', 'confirm');
    d.setAttribute('aria-labelledby', 'confirmTitle');
    const h = el('h2', null, title);
    h.id = 'confirmTitle';
    let answer = false;
    const ok = btn(`btn ${danger ? 'danger' : 'primary'}`, yes, () => { answer = true; d.close(); });
    d.append(el('div', 'dlg-head', h), el('div', 'dlg-body', text && el('p', 'muted', text), other ? el('div', 'choices', ok, btn('btn', other, () => { answer = 'other'; d.close(); }), btn('btn quiet', no, () => d.close()))
      : el('div', 'row', btn('btn quiet', no, () => d.close()), el('span', 'grow'), ok)));
    d.addEventListener('close', () => { d.remove(); done(answer); });
    dialogSetup(d);
    document.body.append(d);
    d.showModal();
    ok.focus();
  });
}

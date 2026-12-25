// The front row: people standing before the stage. Used by the room and by the television.
//   const row = seats(box, { says, most, tap })
//   row.draw(people)      everyone, in order; `me` stands in the middle
//   row.over(pid, text)   words over somebody's head       row.pop(pid, '😂')   an emoji that rises
//   row.hop(pid)          a little jump                     row.talk(pids)       who is speaking; returns the first one's seat
import './seats.css';
import { el, icon, setText } from './dom.js';
import { colourOf, figureOf } from './faces.js';

export function seats(box, { says = null, most = () => 8, tap = null, more = null, space = 84 } = {}) {
  const all = new Map(); // pid -> { node, x }
  let talking = [];
  function place(n) {
    const w = box.clientWidth, u = Math.min(1.6, Math.max(0.3, box.clientHeight / 112)), step = n > 1 ? Math.min(Math.max(space * u, 58), (w - Math.max(62 * u, 50)) / (n - 1)) : 0;
    return { w, u, step };
  }
  function draw(people, me = '') {
    const wide = box.clientWidth;
    if (!wide) return;
    const mine = people.filter(p => p.pid === me), others = people.filter(p => p.pid !== me), room = Math.max(1, Math.min(most(), Math.floor((wide - 40) / 38)));
    const shown = [...mine, ...others].slice(0, room), mid = Math.floor((shown.length - 1) / 2), order = shown.filter(p => p.pid !== me);
    if (mine.length) order.splice(Math.min(mid, order.length), 0, mine[0]);
    const { u, step } = place(order.length), at = order.findIndex(p => p.pid === me), front = at < 0 ? 0 : at % 2;
    const roomy = order.length < 5 || step >= 66;
    box.classList.toggle('roomy', roomy);
    const kept = new Set(order.map(p => p.pid)), twins = new Map();
    for (const [pid, s] of all) if (!kept.has(pid)) { s.node.remove(); all.delete(pid); }
    order.forEach((p, i) => {
      let s = all.get(p.pid);
      if (!s) {
        const node = el(tap ? 'button' : 'span', 'seat', el('span', 'body', el('img')), el('span', 'seat-name cut'));
        if (tap) { node.type = 'button'; node.addEventListener('click', () => tap(all.get(p.pid)?.who || p, node)); }
        node.dataset.pid = p.pid;
        box.append(node);
        all.set(p.pid, s = { node });
      }
      const { node } = s, img = node.querySelector('img'), src = figureOf(p), back = !roomy && i % 2 !== front, st = node.style;
      s.who = p; s.x = (i - (order.length - 1) / 2) * step;
      if (img.getAttribute('src') !== src) { img.src = src; img.alt = ''; }
      const nth = twins.get(src) || 0; twins.set(src, nth + 1);
      img.style.filter = nth ? `hue-rotate(${nth * 40}deg)` : ''; // two people with the same figure: another light
      st.setProperty('--fc', colourOf(p)); st.setProperty('--x', s.x.toFixed(1)); st.setProperty('--y', back ? 24 : 0); st.setProperty('--s', back ? 0.88 : 0.98); st.setProperty('--z', back ? 1 : 2);
      st.setProperty('--w', `${Math.floor(Math.max(44, Math.min(step || 96 * u, 100 * u, wide - (order.length - 1) * step - 2)))}px`); st.setProperty('--n', i);
      node.className = `seat ${p.status || ''}${p.pid === me ? ' me' : ''}${talking.includes(p.pid) ? ' talks' : ''}`;
      const name = p.pid === me ? 'You' : p.name, short = name.length < (roomy ? 11 : 9) ? name : name.split(/\s+/)[0];
      setText(node.lastChild.classList.contains('seat-sign') ? node.children[1] : node.lastChild, short);
      const sign = p.status === 'pocket' ? 'lock' : p.status === 'stopped' ? 'pause' : '';
      if (node.dataset.sign !== sign) { node.dataset.sign = sign; node.querySelector('.seat-sign')?.remove(); if (sign) node.append(el('span', 'seat-sign', icon(sign, sign === 'pause' ? 'fill' : ''))); }
      if (tap) node.setAttribute('aria-label', `${name}${{ pocket: ', listening with the phone locked', stopped: ', paused for themselves', away: ', away', muted: ', sound off' }[p.status] || ''}`);
    });
    if (!more) return;
    const rest = people.length - order.length;
    more.hidden = rest <= 0;
    setText(more, `+${rest}`);
    more.setAttribute('aria-label', `${rest} more ${rest === 1 ? 'person' : 'people'} behind you`);
  }
  /** Speech bubbles: the newest lowest, older ones move up, three at most. */
  function over(pid, text, ms = 5200) {
    const s = all.get(pid);
    if (!s || !says || !says.offsetParent) return;
    const p = el('p', null, text.length > 120 ? `${text.slice(0, 118)}…` : text), half = says.clientWidth / 2;
    p.style.setProperty('--fc', colourOf(s.who)); p.style.setProperty('--x', s.x.toFixed(1)); p.style.setProperty('--shift', '-50%'); p.style.setProperty('--up', '4px');
    says.append(p);
    const w = p.offsetWidth / 2, off = Math.max(-half + w + 12, Math.min(half - w - 12, s.x)) - s.x;
    p.style.setProperty('--shift', `calc(-50% + ${off.toFixed(0)}px)`);
    const list = [...says.querySelectorAll('p:not(.gone)')].reverse();
    let up = talking.length ? 30 : 6;
    for (const b of list) { b.style.setProperty('--up', `${up}px`); up += b.offsetHeight + 6; }
    list.slice(box.closest('.room.video') ? 1 : 3).forEach(end); // over a video nobody may write, so there's room for one
    setTimeout(() => end(p), ms);
  }
  const end = p => { p.classList.add('gone'); setTimeout(() => p.remove(), 360); };
  return {
    draw, over,
    pop(pid, emoji) { const s = all.get(pid); if (!says || !says.offsetParent) return; const e = el('span', 'pop', emoji); e.style.setProperty('--x', (s?.x ?? 0).toFixed(1)); says.append(e); setTimeout(() => e.remove(), 1700); while (says.children.length > 24) says.firstChild.remove(); },
    hop(pid) { const b = all.get(pid)?.node.firstChild; if (!b) return; b.getAnimations?.().filter(a => a.id === 'hop').forEach(a => a.cancel()); const a = b.animate?.([{ transform: 'none' }, { transform: 'translateY(-20px)', offset: 0.32 }, { transform: 'none' }], { duration: 560, easing: 'cubic-bezier(.2, .9, .25, 1)' }); if (a) a.id = 'hop'; },
    talk(pids) { talking = pids; for (const [pid, s] of all) s.node.classList.toggle('talks', pids.includes(pid)); const first = pids.map(p => all.get(p)).find(Boolean); return first ? { node: first.node, colour: colourOf(first.who) } : null; },
    names(yes) { box.classList.toggle('names', yes); },
    clear() { all.clear(); box.querySelectorAll('.seat').forEach(n => n.remove()); says?.replaceChildren(); },
  };
}

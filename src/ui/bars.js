// Friends as bars of light in glass, like the bars in OneMeet's own sign. Used by the room, the television, Home and the
// way in. The light is a picture for each of the eight colours (public/stage/bar-1…8.webp): the browser only moves it.
//   const row = bars(box, { says, more, most, spare, tap, invite, widest, share, side })
//   row.draw(people, me)      everyone, in order; empty glasses for whoever may still come
//   row.over(pid, text)       words over somebody's bar        row.pop(pid, '😂')   an emoji that rises from it
//   row.hop(pid)              the bar jumps and flashes         row.talk(pids)       who speaks: their bar rises and shines up
//   you: p => …               the word in your own bar
//   rise, note, sign: p => …  in a game: how high somebody's bar stands (0…1), the number in it, and an icon at its foot
//   row.move({ bpm, at, going })   the bars dance to the song, everybody's the same way
import './bars.css';
import { el, icon, setText } from './dom.js';
import { calm } from './effects.js';
import { colourOf, lookOf } from './faces.js';

const EASE = 'cubic-bezier(.2, .9, .25, 1)';
const UNEVEN = [0, -0.03, 0.02, 0.05, -0.06, 0.03, -0.02, 0.04]; // no two bars are quite alike
const STEPS = [1, 0.55, 0.8, 0.4, 0.95, 0.6, 0.75, 0.5], BEATS = 8;
/** High at the sides, low in the middle: together they make an M. The first comes left, the second right, and so on inwards. */
export const slotOf = (k, n) => (k % 2 ? n - (k + 1) / 2 : k / 2);
/** How high the bar at place i of n stands, as a part of the highest. */
export const highOf = (i, n) => 0.44 + 0.56 * Math.abs(n > 1 ? (i / (n - 1)) * 2 - 1 : 0.5) ** 1.2 + UNEVEN[i % 8];

/** One bar by itself, still and small: a phone in loud mode, somebody beside a reel. */
export function loneBar(u, ...inside) {
  const li = el('li', 'lone', ...inside);
  li.style.setProperty('--fc', colourOf(u)); li.style.setProperty('--p', `url(/stage/bar-${lookOf(u) + 1}.webp)`);
  return li;
}

export function bars(box, { says = null, more = null, most = () => 7, spare = () => 0, tap = null, invite = null, widest = () => 92, share = () => 0.5, side = 18, rise = () => null, note = () => '', sign = () => '', you = () => 'You' } = {}) {
  const all = new Map(); // pid -> { node, who, x, w, h, dance }
  let talking = [], people = [], me = '', beat = { bpm: 84, at: 0, going: false, from: 0 };

  const quiet = (cls, ...inside) => { const e = el('span', cls, ...inside); e.setAttribute('aria-hidden', 'true'); return e; }; // the bar's own words say it all
  const make = p => {
    const node = el(tap ? 'button' : 'span', 'seat', el('i', 'ray'), el('i', 'spill'), el('i', 'halo'), el('i', 'glass'),
      el('span', 'light', el('span', 'tube', el('span', 'lift', el('span', 'dance', el('i', 'lit'), el('b')))), el('i', 'foot lit')), el('b', 'who'), tap ? el('span', 'sr') : null);
    node.querySelectorAll('.light, .who').forEach(x => x.setAttribute('aria-hidden', 'true'));
    if (tap) { node.type = 'button'; node.addEventListener('click', () => tap(all.get(p.pid)?.who || p, node)); }
    node.dataset.pid = p.pid;
    return node;
  };
  const glassFor = () => {
    const node = el(invite ? 'button' : 'span', 'spare', el('i', 'glass', invite ? el('span', 'plus', icon('plus')) : null), el('b'));
    if (invite) { node.type = 'button'; node.addEventListener('click', () => invite()); }
    return node;
  };
  /** The first empty glass says "Invite", also to a screen reader and the Tab key. The others are the same button once more. */
  const nameGlass = (node, asks) => {
    setText(node.lastChild, asks ? 'Invite' : '');
    if (asks) { node.removeAttribute('aria-hidden'); node.setAttribute('aria-label', 'Invite a friend'); node.tabIndex = 0; } else { node.setAttribute('aria-hidden', 'true'); node.removeAttribute('aria-label'); node.tabIndex = -1; }
  };

  function draw(list = people, mine = me) {
    people = list; me = mine;
    const W = box.clientWidth, H = box.clientHeight;
    box.classList.toggle('none', H < 56);
    if (!W || H < 56) return;
    const mineFirst = list.filter(p => p.pid === me), shown = [...mineFirst, ...list.filter(p => p.pid !== me)].slice(0, Math.max(1, most()));
    const places = spare(), n = Math.max(shown.length, places), w = 2 * Math.floor(Math.min(widest(), (W - 2 * side) / (n + 0.18 * (n - 1)), H / 1.98) / 2), gap = Math.round(w * 0.18), x0 = Math.round((W - (n * w + (n - 1) * gap)) / 2);
    const full = Math.round(Math.min(H * share(H), w * 4.05)), low = Math.min(w * 1.98, H), foot = Math.round(w * 0.5833);
    const tall = i => full * highOf(i, n);
    const place = (node, i, h, style) => { node.style.cssText = Object.entries({ x: x0 + i * (w + gap), w, high: h, full: Math.max(full, h), f: foot, ...style }).map(([k, v]) => `--${k}:${v}`).join(';'); return x0 + i * (w + gap); };

    const kept = new Set(shown.map(p => p.pid)), first = !all.size;
    for (const [pid, s] of all) if (!kept.has(pid)) { s.dance?.cancel(); s.node.remove(); all.delete(pid); }
    shown.forEach((p, k) => {
      const i = slotOf(k, n), dim = ['stopped', 'away', 'offline'].includes(p.status), talks = talking.includes(p.pid) && !dim;
      let s = all.get(p.pid);
      const fresh = !s;
      if (fresh) { all.set(p.pid, s = { node: make(p) }); box.append(s.node); }
      const { node } = s, name = p.pid === me ? you(p) : p.name, short = [...name].length < 9 ? name : name.split(/\s+/)[0], was = s.x;
      const own = rise(p), points = note(p);
      let h = own == null ? Math.max(low, tall(i)) : low + Math.max(0, full - low) * own;
      if (own != null) { /* a game says how high they stand, whatever else they do */ } else if (dim) h = Math.max(low, h * 0.72); else if (talks) h = Math.max(h, Math.min(H * 0.78, w * 4.4, h + full * 0.2));
      s.who = p; s.w = w; s.h = Math.round(h);
      s.x = place(node, i, s.h, { fc: colourOf(p), p: `url(/stage/bar-${lookOf(p) + 1}.webp)`, st: `${w < 50 ? 78 : [...short].length > 6 ? 82 : 100}%` });
      node.className = `seat ${p.status || ''}${dim ? ' dim' : ''}${p.pid === me ? ' me' : ''}${talks ? ' talks' : ''}`;
      node.querySelectorAll('b').forEach(b => setText(b, short));
      const mark = sign(p) || (own != null ? '' : p.status === 'pocket' ? 'lock' : p.status === 'stopped' ? 'pause' : '');
      if ((node.dataset.sign || '') !== mark) { node.dataset.sign = mark; node.querySelector('.seat-sign')?.remove(); if (mark) node.append(quiet('seat-sign', icon(mark, mark === 'pause' ? 'fill' : ''))); }
      if ((node.dataset.note || '') !== points) { node.dataset.note = points; node.querySelector('.seat-note')?.remove(); if (points) node.append(quiet('seat-note num', points)); }
      if (tap) setText(node.querySelector('.sr'), `${name}${{ pocket: ', listening with the phone locked', stopped: ', paused for themselves', away: ', away', muted: ', sound off' }[p.status] || ''}${points ? `, ${points} points` : ''}`);
      if (!calm() && !document.hidden) {
        if (fresh) fill(s, first ? k * 80 : 0);
        else if (was !== s.x) node.animate([{ transform: `translateX(${was - s.x}px)` }, { transform: 'none' }], { duration: 500, easing: EASE });
      }
      dance(s, i);
    });
    // Whoever comes in takes the place of one glass, and the others stay where they are.
    const had = [...box.querySelectorAll('.spare')], asked = had.includes(document.activeElement), empty = [];
    for (let k = shown.length; k < places; k++) { const i = slotOf(k, n); empty.push({ i, node: had.find(x => x.dataset.at === `${i}`) }); }
    const left = had.filter(x => !empty.some(e => e.node === x));
    empty.forEach((e, k) => {
      if (!e.node) box.append(e.node = left.shift() || glassFor());
      e.node.dataset.at = e.i;
      place(e.node, e.i, Math.round(Math.max(low, tall(e.i) * 0.86)));
      nameGlass(e.node, invite && !k);
    });
    left.forEach(x => x.remove());
    if (asked && invite) empty[0]?.node.focus({ preventScroll: true });
    if (!more) return;
    const rest = list.length - shown.length;
    more.hidden = rest <= 0;
    setText(more, `+${rest}`);
    more.setAttribute('aria-label', `${rest} more ${rest === 1 ? 'person' : 'people'} here`);
  }
  /** Somebody comes in: their glass fills with light. */
  function fill({ node, h }, delay) {
    const o = { duration: 900, delay, easing: EASE, fill: 'backwards' };
    node.querySelector('.lift').animate([{ transform: `translateY(${node.style.getPropertyValue('--full')}px)` }, {}], o);
    for (const part of node.querySelectorAll('.spill, .halo, .foot')) part.animate([{ opacity: 0 }, {}], { ...o, duration: 600, delay: delay + 120 });
    node.querySelector('.glass').animate([{ opacity: 1 }, { opacity: 0 }], { ...o, duration: h * 4 });
  }

  // ---------- dancing ----------
  function dance(s, i = s.i) {
    s.i = i;
    const amp = Math.min(13, s.h * 0.05) * (beat.known ? 1 : 0.7), sig = `${beat.bpm}|${amp.toFixed(1)}|${i}`;
    if (calm() || s.node.classList.contains('dim')) { s.dance?.cancel(); s.dance = null; s.sig = ''; return; }
    if (s.sig !== sig || !s.dance) {
      s.dance?.cancel(); s.sig = sig;
      const seed = (i * 7 + 3) % 11, frames = Array.from({ length: BEATS * 2 + 1 }, (_, j) => { const k = j % (BEATS * 2), up = k % 2 ? 0 : STEPS[(k / 2 + seed) % 8] * amp; return { transform: `translateY(${(-up).toFixed(1)}px)`, easing: k % 2 ? 'cubic-bezier(.2, .8, .3, 1)' : 'cubic-bezier(.4, 0, .7, 1)' }; });
      s.dance = s.node.querySelector('.dance').animate(frames, { duration: (BEATS * 60000) / beat.bpm, iterations: Infinity });
      keep(s);
    }
  }
  /** By the clock, not by when this phone gets round to drawing: a busy phone would be steps behind the others. */
  const keep = ({ dance: d }) => { if (beat.going) d.startTime = performance.now() - now(); else { d.pause(); d.currentTime = now(); } };
  const now = () => { const t = beat.at * 1000 + (beat.going ? performance.now() - beat.from : 0), round = (BEATS * 60000) / beat.bpm; return ((t % round) + round) % round; };
  function move({ bpm = 0, at = 0, going = false }) {
    const next = { bpm: bpm || 84, known: !!bpm, at, going, from: performance.now() }, other = next.bpm !== beat.bpm || next.known !== beat.known, turned = next.going !== beat.going;
    const off = Math.abs(((beat.at * 1000 + (beat.going ? next.from - beat.from : 0)) - at * 1000));
    if (!other && !turned && off < 60) return; // still in step
    beat = next;
    for (const s of all.values()) {
      if (other || !s.dance) dance(s);
      if (s.dance) keep(s);
    }
  }

  // ---------- words and reactions ----------
  /** Speech bubbles: the newest lowest, older ones move up, three at most. */
  function over(pid, text, ms = 5200) {
    const s = all.get(pid);
    if (!s || !says?.offsetParent) return;
    const p = el('p', null, text.length > 120 ? `${text.slice(0, 118)}…` : text), W = says.clientWidth;
    p.style.setProperty('--fc', colourOf(s.who)); p.dataset.h = s.h;
    says.append(p);
    const half = p.offsetWidth / 2, mid = s.x + s.w / 2, x = Math.max(12 + half, Math.min(W - 12 - half, mid));
    p.style.setProperty('--x', `${Math.round(x - half)}px`); p.style.setProperty('--tip', `${Math.round(Math.max(20, Math.min(half * 2 - 20, mid - x + half)))}px`);
    let up = 0;
    const list = [...says.querySelectorAll('p:not(.gone)')].reverse(), tight = says.clientHeight < 240;
    for (const b of list) { up = Math.max(up, tight ? 6 : Number(b.dataset.h) + 16); b.style.setProperty('--up', `${up}px`); up += b.offsetHeight + 8; }
    list.slice(tight ? 1 : 3).forEach(end);
    setTimeout(() => end(p), ms);
  }
  const end = p => { p.classList.add('gone'); setTimeout(() => p.remove(), 360); };
  return {
    draw, over, move,
    /** The room can be small or gone for a while: measure again. */
    fit: () => draw(),
    pop(pid, emoji) {
      if (!says?.offsetParent) return;
      const s = all.get(pid), e = el('span', 'pop', emoji);
      e.style.setProperty('--x', `${s ? s.x + s.w / 2 : says.clientWidth / 2}px`); e.style.setProperty('--up', `${s ? Math.min(s.h - s.w * 0.4, says.clientHeight - 60) : 20}px`);
      says.append(e);
      setTimeout(() => e.remove(), 1700);
      while (says.children.length > 24) says.firstChild.remove();
    },
    hop(pid) {
      const s = all.get(pid);
      if (!s || calm()) return;
      const light = s.node.querySelector('.light'), halo = s.node.querySelector('.halo');
      for (const part of [light, halo]) part.getAnimations().filter(a => a.id === 'hop').forEach(a => a.cancel());
      light.animate([{ transform: 'none' }, { transform: 'translateY(-22px)', offset: 0.3 }, { transform: 'none' }], { id: 'hop', duration: 560, easing: EASE });
      halo.animate([{ opacity: 1, transform: 'none' }, { opacity: 1, transform: 'translateY(-22px)', offset: 0.3 }, { transform: 'none' }], { id: 'hop', duration: 700, easing: EASE });
    },
    talk(pids) { if (pids.join() === talking.join()) return; talking = pids; if (people.length) draw(); },
    clear() { for (const s of all.values()) s.dance?.cancel(); all.clear(); people = []; talking = []; box.querySelectorAll('.seat, .spare').forEach(x => x.remove()); says?.replaceChildren(); },
  };
}

// Everybody who's here, as a tube of light with their figure in it, shoulders up. Used by the room, the television and the way in;
// the first screen shows the same five in plain HTML (src/front). Each figure is a picture in its own light (public/stage/who-1…8.webp),
// and on your own phone you're always the bone one (me-1…8.webp). The browser only moves a shade over it, and the tube a little.
//   const row = capsules(box, { says, more, most, spare, tap, invite, widest, whole, side })
//   row.draw(people, me)      everyone: you in the middle, the others to both sides; outlines for whoever may still come
//   row.move({ bpm, at, going })   everybody's light feels the song's kick: hard on 1, softer on 3, 40 ms from one to the next
//   row.rest()                while nobody can see them
//   row.hop(pid)              the light flares up on the next beat        row.pop(pid, '😂')   and an emoji stands over it
//   row.over(pid, text)       words over somebody's head                  row.talk(pids)       who speaks: their light stays up
//   you: p => …               the word under your own
//   more                      an element that takes the last place and says how many others there are, when there are more than fit
//   whole: () => true         the whole tube is in the picture (a laptop); otherwise it reaches out of the top of the screen
//   rise, note, sign: p => …  in a game: how high somebody's light stands (0…1), the number in it, and an icon at its foot
import './capsules.css';
import { el, icon, setText } from './dom.js';
import { calm } from './effects.js';
import { lightFor, lookOf } from './faces.js';
import { EASE, feel, follow } from './kick.js';

const TALL = 4.5, NAME = 24; // NAME: the line under a tube
/** You (or whoever is first) stand in the middle, the next ones beside you, and so on outwards. */
export const slotOf = (k, n) => { const by = (k + 1) >> 1; return ((n - 1) >> 1) + (k % 2 === n % 2 ? -by : by); };

/** One light by itself, still and small: a phone in loud mode, somebody beside a reel. */
export function loneLight(u, mine = false, ...inside) {
  const li = el('li', 'lone', ...inside);
  li.style.setProperty('--c', lightFor(u, mine)); li.style.setProperty('--p', `url(/stage/${mine ? 'me' : 'who'}-${lookOf(u) + 1}.webp)`);
  return li;
}

export function capsules(box, { says = null, more = null, most = () => 7, spare = () => 0, tap = null, invite = null, widest = () => 140, whole = () => false, side = 12, rise = () => null, note = () => '', sign = () => '', you = () => 'You' } = {}) {
  const all = new Map(), kick = follow(); // all: pid -> { node, who, x, w, h, i, felt }
  let talking = [], people = [], me = '', seats = 0, asleep = false;

  const quiet = (cls, ...inside) => { const e = el('span', cls, ...inside); e.setAttribute('aria-hidden', 'true'); return e; }; // the name says it all
  const picture = p => { const i = el('img'); i.alt = ''; i.decoding = 'async'; i.draggable = false; i.src = `/stage/${p.pid === me ? 'me' : 'who'}-${lookOf(p) + 1}.webp`; return i; };
  const make = p => {
    const node = el(tap ? 'button' : 'span', 'seat', el('i', 'spill'), el('i', 'tube', picture(p), el('i', 'shade')), el('b', 'who'), tap ? el('span', 'sr') : null);
    if (tap) { node.querySelector('.who').setAttribute('aria-hidden', 'true'); node.type = 'button'; node.addEventListener('click', () => tap(all.get(p.pid)?.who || p, node)); }
    node.dataset.pid = p.pid;
    return node;
  };
  const outline = () => {
    const node = el(invite ? 'button' : 'span', 'spare', el('i', 'tube', invite ? icon('plus') : null), el('b', 'who'));
    if (invite) { node.type = 'button'; node.addEventListener('click', () => invite()); }
    return node;
  };
  /** The outline next to you says "Invite", also to a screen reader and the Tab key. The others are the same key once more. */
  const nameOutline = (node, asks) => {
    setText(node.lastChild, asks ? 'Invite' : '');
    node.classList.toggle('asks', asks);
    if (asks) { node.removeAttribute('aria-hidden'); node.setAttribute('aria-label', 'Invite a friend'); node.tabIndex = 0; } else { node.setAttribute('aria-hidden', 'true'); node.removeAttribute('aria-label'); node.tabIndex = -1; }
  };
  /** Who stands where. Whoever is here keeps their place when somebody comes or goes; only a longer row moves them along. */
  function places(shown, n, rest) {
    const at = new Map(), free = Array.from({ length: n }, (_, k) => slotOf(k, n)).filter(i => !rest || i < n - 1), take = (pid, i) => { at.set(pid, i); free.splice(free.indexOf(i), 1); };
    const mine = shown.find(p => p.pid === me);
    if (mine) take(me, free[0]);
    if (n === seats) for (const p of shown) { const i = all.get(p.pid)?.i; if (!at.has(p.pid) && free.includes(i)) take(p.pid, i); }
    for (const p of shown) if (!at.has(p.pid)) take(p.pid, free[0]);
    seats = n;
    return { at, free };
  }

  function draw(list = people, mine = me) {
    people = list; me = mine;
    const W = box.clientWidth, room = box.clientHeight - NAME, fits = whole();
    box.classList.toggle('none', room < 44);
    if (!W || room < 44) return;
    const fit = Math.max(1, most()), shown = [...list.filter(p => p.pid === me), ...list.filter(p => p.pid !== me)].slice(0, more && list.length > fit ? fit - 1 : fit);
    const rest = list.length - shown.length, n = Math.max(shown.length + (more && rest ? 1 : 0), spare()), game = shown.some(p => rise(p) != null);
    const GAP = fits ? 0.16 : 0.145; // as on the first screen: a laptop, a phone
    // (under a video there's little height: then a light is as wide as a thumb, rather than as slim as the others)
    const w = 2 * Math.floor(Math.min(widest(), (W - 2 * side) / (n + GAP * (n - 1)), fits || game ? Math.max(room / 2.4, Math.min(44, room / 1.9)) : 999) / 2), gap = Math.round(w * GAP), x0 = Math.round((W - (n * w + (n - 1) * gap)) / 2);
    const full = Math.round(fits || game ? Math.min(room, w * TALL) : Math.max(w * TALL, room + w * 0.5)), up = fits ? Math.round((room - full) / 2) : 0, low = Math.min(full, Math.round(w * 1.62));
    const stand = (node, i, h) => { node.style.cssText = `--x:${x0 + i * (w + gap)};--y:${up};--w:${w};--h:${h};`; return x0 + i * (w + gap); };
    box.style.setProperty('--name', `${w < 50 ? 11 : 12}px`);

    const kept = new Set(shown.map(p => p.pid)), first = !all.size, { at, free } = places(shown, n, more && rest);
    for (const [pid, s] of all) if (!kept.has(pid)) { s.felt?.forEach(a => a.cancel()); s.node.remove(); all.delete(pid); }
    shown.forEach((p, k) => {
      const i = at.get(p.pid), dim = ['stopped', 'away', 'offline', 'missing', 'failed'].includes(p.status), talks = talking.includes(p.pid) && !dim;
      let s = all.get(p.pid);
      const fresh = !s;
      if (fresh) { all.set(p.pid, s = { node: make(p), look: lookOf(p) }); box.append(s.node); }
      const { node } = s, name = p.pid === me ? you(p) : p.name, short = [...name].length < 9 ? name : name.split(/\s+/)[0], was = s.x, points = note(p), own = rise(p);
      if (s.look !== lookOf(p)) { s.look = lookOf(p); node.querySelector('img').replaceWith(picture(p)); }
      Object.assign(s, { who: p, w, h: own == null ? full : Math.round(low + (full - low) * own), i });
      s.x = stand(node, i, s.h);
      node.style.setProperty('--c', lightFor(p, p.pid === me));
      node.className = `seat ${p.status || ''}${dim ? ' dim' : ''}${p.pid === me ? ' me' : ''}${talks ? ' talks' : ''}`;
      setText(node.querySelector('.who'), short);
      const mark = sign(p) || (own != null ? '' : { pocket: 'lock', stopped: 'pause', missing: 'warn', failed: 'warn' }[p.status] || '');
      if ((node.dataset.sign || '') !== mark) { node.dataset.sign = mark; node.querySelector('.seat-sign')?.remove(); if (mark) node.append(quiet('seat-sign', icon(mark, mark === 'pause' ? 'fill' : ''))); }
      if ((node.dataset.note || '') !== points) { node.dataset.note = points; node.querySelector('.seat-note')?.remove(); if (points) node.append(quiet('seat-note num', points)); }
      if (tap) setText(node.querySelector('.sr'), `${name}${{ pocket: ', listening with the phone locked', stopped: ', paused for themselves', away: ', away', muted: ', sound off', missing: ', without this song', failed: ', can’t play this song' }[p.status] || ''}${points ? `, ${points} points` : ''}`);
      if (!calm() && !document.hidden) {
        if (fresh) lightUp(s, first ? k * 40 : kick.wait());
        else if (was !== s.x) node.animate([{ transform: `translateX(${was - s.x}px)` }, { transform: 'none' }], { duration: 200, easing: EASE });
      }
      feelIt(s);
    });
    settle();
    // Whoever comes in takes the place of one outline, and the others stay where they are.
    const had = [...box.querySelectorAll('.spare')], asked = had.includes(document.activeElement), empty = shown.length < spare() ? free.slice(0, spare() - shown.length).map(i => ({ i, node: had.find(x => x.dataset.at === `${i}`) })) : [];
    const left = had.filter(x => !empty.some(e => e.node === x));
    empty.forEach((e, k) => {
      if (!e.node) box.append(e.node = left.shift() || outline());
      e.node.dataset.at = e.i;
      stand(e.node, e.i, full);
      nameOutline(e.node, !!invite && !k);
    });
    left.forEach(x => x.remove());
    if (asked && invite) empty[0]?.node.focus({ preventScroll: true });
    if (!more) return;
    more.hidden = !rest;
    if (!rest) return;
    stand(more, n - 1, game ? low : full);
    setText(more, `+${rest}`);
    if (more.type) more.setAttribute('aria-label', `${rest} more ${rest === 1 ? 'person' : 'people'} here`);
  }
  /** Something on top of the beat, once. Where two movements pull at the same thing the browser can't do the beat by itself and wakes
   *  the page for every picture, also when the second is long over. So afterwards the beat begins anew, at the same place. */
  function once(s, part, frames, o) {
    const a = s.node.querySelector(part).animate(frames, o);
    s.extra = (s.extra || 0) + 1;
    a.onfinish = a.oncancel = () => { a.onfinish = a.oncancel = null; if (!--s.extra && all.get(s.who.pid) === s) { s.sig = null; feelIt(s); } };
  }
  /** Somebody comes in: their light goes on. */
  function lightUp(s, delay) {
    for (const part of ['img', '.spill']) once(s, part, [{ opacity: 0 }, {}], { duration: 200, delay, easing: EASE, fill: 'backwards' });
  }

  // ---------- the beat ----------
  function feelIt(s) {
    const bar = kick.bar(), on = kick.going && !calm() && !s.node.classList.contains('dim'), sig = on ? `${bar}|${s.i}` : '';
    if (s.sig === sig) return;
    s.felt?.forEach(a => a.cancel());
    s.sig = sig; s.felt = null;
    if (!on) return;
    const o = { duration: bar, iterations: Infinity }, part = q => s.node.querySelector(q);
    s.felt = [part('.tube').animate(feel(bar, k => ({ transform: `scale(${(1 + 0.035 * k).toFixed(4)})` })), o), part('.shade').animate(feel(bar, k => ({ opacity: (0.4 - 0.4 * k).toFixed(3) })), o), part('.spill').animate(feel(bar, k => ({ opacity: (0.2 + 0.3 * k).toFixed(3) })), o)];
    keep(s);
  }
  /** By the clock, not by when this phone gets round to drawing. From one to the next 40 ms: a choir, not a metronome. */
  const keep = s => { const from = kick.began() + s.i * 40; s.felt?.forEach(a => { a.startTime = from; }); };
  function move(beat) {
    if (!kick.take(beat) && !asleep) return;
    asleep = false;
    box.classList.toggle('going', kick.going);
    for (const s of all.values()) { feelIt(s); keep(s); }
  }

  // ---------- words and reactions ----------
  const head = s => Math.round((Number(s.node.style.getPropertyValue('--y')) || 0) + NAME + s.w * 1.5); // how high the top of a head is
  function over(pid, text, ms = 5200) {
    const s = all.get(pid);
    if (!s || !says?.offsetParent) return;
    const p = el('p', null, text.length > 120 ? `${text.slice(0, 118)}…` : text);
    p.style.setProperty('--c', lightFor(s.who, pid === me)); p.dataset.who = pid;
    says.append(p);
    settle();
    setTimeout(() => end(p), ms);
  }
  /** Each above its own light, and inside the stage: again whenever the lights move, for example because the chat opens beside them.
   *  The newest lowest, older ones move up, three at most. */
  function settle() {
    const list = says?.offsetParent ? [...says.querySelectorAll('p:not(.gone)')].reverse() : [];
    if (!list.length) return;
    // Never over the room's bar: that's how far down `says` is padded. What has no more room between the two goes.
    const W = says.clientWidth, tight = says.clientHeight < 200, high = says.clientHeight - parseFloat(getComputedStyle(says).paddingTop);
    let up = 0;
    list.forEach((b, i) => {
      const s = all.get(b.dataset.who), w = b.offsetWidth;
      if (s) { b.dataset.h = head(s); b.style.setProperty('--x', `${Math.round(Math.max(12, Math.min(W - 12 - w, s.x + s.w / 2 - w / 2)))}px`); }
      up = Math.max(up, tight ? 6 : Number(b.dataset.h) + 6);
      if (i && (i >= (tight ? 1 : 3) || up + b.offsetHeight > high)) return end(b);
      up = Math.max(0, Math.min(up, high - b.offsetHeight));
      b.style.setProperty('--up', `${up}px`);
      up += b.offsetHeight + 6;
    });
  }
  const end = p => { p.classList.add('gone'); setTimeout(() => p.remove(), 220); };
  return {
    draw, over, move,
    /** The room can be small or gone for a while: measure again. */
    fit: () => draw(),
    pop(pid, emoji) {
      if (!says?.offsetParent) return;
      const s = all.get(pid), e = el('span', 'pop', emoji), delay = kick.wait();
      e.style.setProperty('--x', `${s ? s.x + s.w / 2 : says.clientWidth / 2}px`); e.style.setProperty('--up', `${s ? Math.min(head(s), says.clientHeight - 56) : 20}px`); e.style.setProperty('--wait', `${Math.round(delay)}ms`);
      says.append(e);
      setTimeout(() => e.remove(), delay + 1600);
      while (says.children.length > 24) says.firstChild.remove();
    },
    hop(pid) {
      const s = all.get(pid);
      if (!s || calm()) return;
      const o = { id: 'hop', duration: 640, delay: kick.wait(), easing: EASE };
      for (const [q, to] of [['.shade', 0], ['.spill', 0.7]]) {
        s.node.querySelector(q).getAnimations().filter(a => a.id === 'hop').forEach(a => a.cancel());
        once(s, q, [{ opacity: to, offset: 0.15 }, { opacity: to, offset: 0.4 }, {}], o);
      }
    },
    /** Nobody can see them: then nothing moves, until the next `move`. */
    rest() { if (asleep) return; asleep = true; for (const s of all.values()) { s.felt?.forEach(a => a.cancel()); s.felt = s.sig = null; } },
    talk(pids) { if (pids.join() === talking.join()) return; talking = pids; if (people.length) draw(); },
    clear() { for (const s of all.values()) s.felt?.forEach(a => a.cancel()); all.clear(); people = []; talking = []; seats = 0; box.querySelectorAll('.seat, .spare').forEach(x => x.remove()); says?.replaceChildren(); },
  };
}

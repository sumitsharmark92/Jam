// The big view of a shared screen. On a phone a wide picture is turned on its side, so it fills the glass: held upright it would be
// no larger than in the room. Android turns the page itself, where it doesn't (an iPhone) the picture is turned here.
// Two fingers or a double tap make it larger still, one finger moves it. The page's own box is used, never the browser's player.
import { $, btn, el, setText } from '../../ui/dom.js';
import { isPhone } from '../../utils/links.js';
import { store } from '../../utils/storage.js';

const root = document.documentElement;
const landscape = () => innerWidth > innerHeight;
const clamp = (n, most) => Math.max(-most, Math.min(most, n));

/** `box` holds the video and the row with its keys. `back` puts it into its place in the room again. */
export function bigView({ box, video, row, open: key, back }) {
  let on = false, chosen = null, settling = false, turned = false, zoom = 1, x = 0, y = 0, resting = 0, awake = null, locking = 0, held = null; // held: how the phone was held before it was turned
  const turn = btn('btn small', 'Turn', () => { chosen = !lying(); lock(); }, { icon: 'turn', small: true }), shut = btn('btn small', 'Close', () => close(), { icon: 'x', small: true });
  const tip = el('p', 'big-tip', 'Two fingers make it larger');
  turn.hidden = shut.hidden = tip.hidden = true;
  row.append(turn, shut);
  box.append(tip); // (in the box, so it lies the same way as the picture)

  /** Should the picture lie on its long side? What somebody chose counts, then its own shape. Null: it's nearly square, leave it. */
  const lying = () => { const shape = video.videoWidth / video.videoHeight; return chosen ?? (shape > 1.2 ? true : shape < 0.83 ? false : null) ?? landscape(); };
  function fit() {
    if (!on) return;
    turned = isPhone && !settling && landscape() !== lying();
    box.classList.toggle('turned', turned);
    move();
  }
  function move() {
    const w = box.offsetWidth, h = box.offsetHeight, k = Math.min(w / video.videoWidth, h / video.videoHeight) || 1;
    x = clamp(x, Math.max(0, (video.videoWidth * k * zoom - w) / 2));
    y = clamp(y, Math.max(0, (video.videoHeight * k * zoom - h) / 2));
    video.style.transform = zoom === 1 ? '' : `translate(${x}px, ${y}px) scale(${zoom})`;
  }
  /** Larger or smaller around one spot, counted from the middle: what's under the fingers stays there. */
  function scale(to, at = [0, 0]) {
    const next = Math.max(1, Math.min(6, to)), k = next / zoom;
    x = at[0] - (at[0] - x) * k; y = at[1] - (at[1] - y) * k;
    zoom = next;
    move();
  }
  const turnedTo = async want => { for (let i = 0; i < 12 && landscape() !== want(); i++) await new Promise(r => setTimeout(r, 50)); };
  async function lock() {
    const mine = ++locking;
    if (isPhone && document.fullscreenElement && landscape() !== lying()) {
      settling = true;
      held ??= landscape() ? 'landscape' : 'portrait';
      const did = await screen.orientation?.lock?.(lying() ? 'landscape' : 'portrait').then(() => true, () => false);
      if (did) await turnedTo(lying);
      if (mine !== locking) return;
      settling = false;
    }
    fit();
  }
  /** The keys go after a moment, and come back with a tap. */
  function keys(show = true) {
    clearTimeout(resting);
    box.classList.toggle('resting', !show);
    if (show && on) resting = setTimeout(() => { if (!row.matches(':focus-within:has(:focus-visible)')) keys(false); }, tip.hidden ? 4000 : 9000);
  }

  async function open() {
    if (on) return;
    on = true; locking++; chosen = null; zoom = 1; x = y = 0;
    document.body.append(box);
    box.classList.add('big');
    box.setAttribute('role', 'dialog');
    $('.app').inert = true;
    key.hidden = true; shut.hidden = false; turn.hidden = !isPhone;
    video.play().catch(() => {});
    history.pushState({ ...history.state, big: true }, ''); // the phone's back button closes it
    keys();
    shut.focus({ preventScroll: true });
    settling = isPhone;
    fit();
    navigator.wakeLock?.request('screen').then(l => { if (on) awake = l; else l.release(); }).catch(() => {});
    await root.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {}); // (an iPhone has none for a page: it fills the page then)
    if (!on) return;
    settling = false;
    await lock();
    if (on && isPhone && !store.get('jam:zoomtip')) { store.set('jam:zoomtip', '1'); tip.hidden = false; keys(); setTimeout(() => { tip.hidden = true; }, 9000); } // (longer the first time: Android lays a card over it then)
  }
  /** Turns the phone back to how it was held, and only then lets go: Android would leave it lying until it's moved. */
  async function letGo() {
    const mine = locking, way = held;
    held = null;
    if (way && await screen.orientation.lock(way).then(() => true, () => false)) await turnedTo(() => way === 'landscape');
    if (mine !== locking) return; // opened again in the meantime
    try { screen.orientation?.unlock?.(); } catch { /* it wasn't locked */ }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  function close({ step = true } = {}) {
    if (!on) return;
    on = false; locking++;
    clearTimeout(resting);
    awake?.release().catch(() => {}); awake = null;
    box.classList.remove('big', 'turned', 'resting');
    box.removeAttribute('role');
    video.style.transform = '';
    $('.app').inert = false;
    key.hidden = false; shut.hidden = turn.hidden = tip.hidden = true;
    letGo();
    if (step && history.state?.big) history.back();
    back();
  }

  // ---------- fingers ----------
  const fingers = new Map();
  let far = 0, from = 1, moved = false, last = 0, tap = 0;
  /** Where on the picture, from its middle, however it's turned. */
  const spot = e => { const a = e.clientX - innerWidth / 2, b = e.clientY - innerHeight / 2; return turned ? [b, -a] : [a, b]; };
  const middle = () => { const all = [...fingers.values()]; return [0, 1].map(i => all.reduce((n, p) => n + p[i], 0) / all.length); };
  const apart = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  video.addEventListener('pointerdown', e => {
    if (!on) return;
    video.setPointerCapture(e.pointerId);
    if (!fingers.size) moved = false;
    fingers.set(e.pointerId, spot(e));
    if (fingers.size === 2) { far = apart(); from = zoom; moved = true; }
  });
  video.addEventListener('pointermove', e => {
    if (!on || !fingers.has(e.pointerId)) return;
    const was = middle(), old = fingers.get(e.pointerId), now = spot(e);
    if (!moved && Math.hypot(now[0] - old[0], now[1] - old[1]) < 8) return; // a tap is never quite still
    moved = true;
    fingers.set(e.pointerId, now);
    const at = middle();
    x += at[0] - was[0]; y += at[1] - was[1];
    if (fingers.size === 2) scale((from * apart()) / (far || 1), at); else move();
  });
  const up = e => {
    if (!fingers.delete(e.pointerId) || fingers.size || !on) return;
    if (moved || e.type !== 'pointerup') return;
    clearTimeout(tap);
    if (e.timeStamp - last < 300) { last = 0; if (zoom > 1) { zoom = 1; x = y = 0; move(); } else scale(2.5, spot(e)); return; }
    last = e.timeStamp;
    tap = setTimeout(() => on && keys(box.classList.contains('resting')), 300);
  };
  video.addEventListener('pointerup', up);
  video.addEventListener('pointercancel', up);
  video.addEventListener('wheel', e => { if (on) { e.preventDefault(); scale(zoom * Math.exp(-e.deltaY / 400), spot(e)); } }, { passive: false });
  video.addEventListener('click', () => { if (!on) open(); });
  box.addEventListener('pointermove', e => { if (on && e.pointerType === 'mouse') keys(); });
  row.addEventListener('focusin', () => on && keys());

  const stop = new AbortController(), also = { signal: stop.signal };
  addEventListener('resize', fit, also);
  addEventListener('popstate', () => { if (on && !history.state?.big) close({ step: false }); }, also);
  addEventListener('keydown', e => { if (on && e.key === 'Escape') { e.stopPropagation(); close(); } }, { ...also, capture: true });
  document.addEventListener('fullscreenchange', () => { if (on && !document.fullscreenElement) close(); }, also);
  key.addEventListener('click', open);
  setText(key.lastChild, 'Big view');
  return {
    get on() { return on; },
    open, close,
    /** The shared phone was turned: the picture has another shape now. */
    shape() { if (on) { chosen = null; zoom = 1; lock(); } },
    gone(step) { close({ step }); stop.abort(); },
  };
}

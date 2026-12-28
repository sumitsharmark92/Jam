// Reels together: everybody in the room sees the same reel, and one swipe moves them all. Shorts come from YouTube by topic
// and loop by the room's clock; a reel from Instagram stands in Instagram's own frame, where everyone taps play themselves.
// Nothing may lie over either of them, so what friends write and send appears in the panel below, which is also where you swipe.
// Sends: chat:say. Listens: render, reels:open, reels:share (a link), chat:message, react:seen, room:left
import './reels.css';
import { $, btn, el, setText } from '../../ui/dom.js';
import { emit, on } from '../../core/bus.js';
import { S, can, people } from '../../core/state.js';
import { ask, socket } from '../../core/socket.js';
import { serverNow } from '../../core/clock.js';
import { toast } from '../../ui/toast.js';
import { nameColor } from '../../ui/faces.js';
import { loneBar } from '../../ui/bars.js';
import { calm, floatReaction } from '../../ui/effects.js';
import { changed } from '../../utils/changed.js';
import { local } from '../../engine/index.js';
import { loadApi } from '../../engine/video.js';
import { reelLink } from '../../utils/links.js';
import { pidBlocked } from '../safety/index.js';

const view = $('#reelsView'), frame = $('#reelFrame');
const TOPICS = [['mix', 'For you all'], ['funny', 'Funny'], ['bollywood', 'Bollywood'], ['cricket', 'Cricket'], ['dance', 'Dance'], ['food', 'Food'], ['animals', 'Animals'], ['magic', 'Satisfying']];
let open = false, away = false, shown = '', yt = null, ready = null, paused = false, busy = false, watch = 0, lock = null, tried = 0, mutedByUs = false;
const now = () => S.room?.reels || null;

// ---------- opening and closing ----------
/** `away`: this person closed it for themselves; the others go on. */
function draw() {
  const x = now(), want = !!x && !away && !local.remote;
  $('#reelsBack').hidden = !x || want;
  if (!x) away = false;
  if (want !== open) show(want);
  if (!open) return;
  const { now: r } = x, may = can('skip');
  for (const b of $('#reelsTopics').querySelectorAll('[data-topic]')) b.setAttribute('aria-pressed', String(b.dataset.topic === x.topic));
  $('#reelsTopics').hidden = !may || !S.config.sources.youtube;
  $('#reelNext').hidden = $('#reelBack').hidden = !may;
  $('#reelBack').disabled = !x.back;
  $('#reelNext').disabled = !x.next && !x.topic;
  setText($('#reelNext').lastChild, x.next?.by ? `Next: from ${x.next.by}` : 'Next reel');
  setText($('#reelTitle'), r.title || 'A reel');
  company();
  setText($('#reelBy'), [r.by && `Shared by ${r.by}`, r.author, r.src === 'instagram' && 'Instagram lets everyone press play themselves'].filter(Boolean).join('. '));
  if (r.id !== shown) turn(r);
}
/** Everybody who watches stands beside the reel, as their bar of light: half of them on each side. */
const sides = ['left', 'right'].map(c => el('ul', `reels-side ${c}`));
sides.forEach((ul, k) => ul.setAttribute('aria-label', k ? 'Also watching' : 'Watching with you'));
frame.append(el('div', 'reels-sides', ...sides));
function company() {
  const all = people().sort((a, b) => (b.pid === S.myPid) - (a.pid === S.myPid));
  if (!changed('reels-company', [S.myPid, all.map(u => [u.pid, u.name, u.face])])) return;
  sides.forEach((ul, k) => {
    ul.replaceChildren(...all.filter((_, i) => i % 2 === k).slice(0, 4).map(u => {
      const li = loneBar(u, el('b', null, u.pid === S.myPid ? 'You' : u.name.split(/\s+/)[0]));
      li.dataset.pid = u.pid;
      return li;
    }));
    ul.hidden = !ul.children.length;
  });
}
function show(yes) {
  open = yes;
  view.hidden = !yes;
  document.body.classList.toggle('reels-on', yes);
  emit('hall:move');
  clearInterval(watch);
  if (yes) {
    watch = setInterval(keep, 1000);
    navigator.wakeLock?.request('screen').then(l => { if (open) lock = l; else l.release(); }).catch(() => {});
    if (!view.contains(document.activeElement)) view.focus({ preventScroll: true });
  } else {
    lock?.release().catch(() => {}); lock = null;
    shown = '';
    try { yt?.stopVideo(); } catch { /* not ready */ }
    frame.querySelector('.insta')?.remove();
    setText($('#reelsLine'), '');
  }
}
on('render', draw);
on('room:left', () => { away = false; $('#reelsBack').hidden = true; if (open) show(false); });
$('#reelsReturn').onclick = () => { away = false; draw(); };
$('#reelsClose').onclick = async () => {
  if (!can('skip') || (S.room.users.length > 1 && now()?.byPid !== S.myPid && !S.isCtl)) { away = true; return draw(); } // somebody else's: only close mine
  const r = await ask('reels:end');
  if (!r?.ok) toast(r?.error || 'Couldn’t close the reels.');
};
async function start(topic) {
  if (busy) return;
  busy = true;
  view.classList.add('loading');
  const r = await ask('reels:start', { topic });
  busy = false;
  view.classList.remove('loading');
  if (!r?.ok) toast(r?.error || 'Couldn’t load reels right now.', { ms: 6000 });
}
on('reels:open', () => {
  if (now()) { away = false; return draw(); }
  if (!S.config.sources.youtube) return toast('Copy the link of a reel in Instagram, and paste it into the search.', { ms: 7000 });
  start('mix');
});
/** A link to a reel: from the search, from another app's Share, or from the box down here. */
on('reels:share', url => {
  const send = async () => {
    const r = await ask('reels:add', { url });
    toast(!r?.ok ? r?.error || 'Couldn’t add that reel.' : r.started ? 'Your reel is on for everyone' : r.there ? 'That one is already on its way' : r.ahead ? `Your reel comes after ${r.ahead} more` : 'Your reel is next', { ms: 5000 });
  };
  away = false;
  if (S.roomCode) return send();
  emit('room:create', { then: send });
});
$('#reelsTopics').append(...TOPICS.map(([t, name]) => { const b = btn('chip', name, () => start(t)); b.dataset.topic = t; return el('li', null, b); }));

// ---------- the reel ----------
const player = () => (ready ||= loadApi().then(() => new Promise(ok => {
  yt = new window.YT.Player('reelPlayer', {
    width: '100%', height: '100%', playerVars: { controls: 0, disablekb: 1, rel: 0, playsinline: 1, iv_load_policy: 3, fs: 0, origin: location.origin },
    events: {
      onReady: () => { yt.getIframe?.().setAttribute('title', 'The reel'); ok(yt); },
      onStateChange: ({ data }) => {
        if (!open) return;
        if (data === 1) { tried = 0; if (paused) { paused = false; keep(); } } else if (data === 2) paused = true; else if (data === 0) keep(true);
      },
      onError: () => { if (!open) return; setText($('#reelBy'), 'YouTube doesn’t play this one here.'); if (now()?.byPid === S.myPid) setTimeout(() => go(1), 1200); },
    },
  });
}))).catch(e => { ready = null; throw e; });
/** Where everybody is in this reel: it goes round and round. */
const place = () => { const x = now(), len = yt?.getDuration?.() || x.now.duration || 30; return Math.max(0, (serverNow() - x.at) / 1000) % len; };
async function turn(r) {
  shown = r.id; paused = false; tried = 0;
  const insta = r.src === 'instagram';
  view.classList.toggle('from-insta', insta);
  frame.querySelector('.insta')?.remove();
  if (insta) {
    try { yt?.stopVideo(); } catch { /* not ready */ }
    const f = el('iframe', 'insta');
    f.src = `https://www.instagram.com/reel/${encodeURIComponent(r.ref)}/embed/`;
    f.title = 'A reel on Instagram';
    f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    return frame.append(f);
  }
  try { await player(); } catch { return toast('YouTube didn’t load. Check your connection.'); }
  if (!open || shown !== r.id) return;
  yt.loadVideoById({ videoId: r.ref, startSeconds: serverNow() < now().at ? 0 : place() });
  if (local.muted) yt.mute(); else if (!mutedByUs) yt.unMute();
  yt.setVolume(Math.round(local.volume * 100));
}
/** Once a second: still together? And did the browser let it play at all? */
function keep(ended = false) {
  const x = now();
  if (!open || !yt || paused || document.hidden || x?.now.src !== 'youtube' || shown !== x.now.id || !yt.getPlayerState) return;
  const state = yt.getPlayerState(), len = yt.getDuration?.() || 0;
  if (state !== 1 && !ended) {
    // Some browsers let a video start by itself only without sound. Better silent than still, with a button for the sound.
    if (state !== 3 && ++tried === 4) { mutedByUs = true; yt.mute(); yt.playVideo(); $('#reelSound').hidden = false; }
    return;
  }
  if (len < 1) return;
  const at = place(), gap = Math.abs(yt.getCurrentTime() - at), off = Math.min(gap, len - gap);
  if (ended || off > 0.7) { yt.seekTo(at, true); if (ended) yt.playVideo(); }
}
$('#reelSound').onclick = () => { mutedByUs = false; yt?.unMute(); yt?.playVideo(); $('#reelSound').hidden = true; };

// ---------- moving on: a button, a swipe on the panel, the wheel, the arrow keys ----------
let moved = 0;
async function go(step) {
  const x = now();
  if (!x || !open || !can('skip') || Date.now() - moved < 350) return;
  moved = Date.now();
  const r = await ask('reels:go', { from: x.now.id, step });
  if (r && !r.ok && r.error) toast(r.error);
}
$('#reelNext').onclick = () => go(1);
$('#reelBack').onclick = () => go(-1);
let from = null, swiped = 0;
const deck = $('#reelsDeck');
deck.addEventListener('pointerdown', e => { if (!e.target.closest('input')) from = { y: e.clientY, x: e.clientX, id: e.pointerId }; });
deck.addEventListener('pointermove', e => {
  if (from?.id !== e.pointerId) return;
  if (Math.abs(e.clientY - from.y) > 8 && !deck.hasPointerCapture(e.pointerId)) deck.setPointerCapture(e.pointerId); // it may end over the reel, which would swallow it
  deck.style.setProperty('--pull', `${Math.max(-46, Math.min(46, (e.clientY - from.y) * 0.45)).toFixed(0)}px`);
});
const drop = e => {
  deck.style.setProperty('--pull', '0px');
  const f = from; from = null;
  if (!f || e.type === 'pointercancel') return;
  const y = e.clientY - f.y;
  if (Math.abs(y) < 44 || Math.abs(y) < Math.abs(e.clientX - f.x)) return;
  swiped = Date.now();
  go(y < 0 ? 1 : -1);
};
deck.addEventListener('click', e => { if (Date.now() - swiped < 300) { e.stopPropagation(); e.preventDefault(); } }, true); // the end of a swipe isn't a tap
deck.addEventListener('pointerup', drop);
deck.addEventListener('pointercancel', drop);
view.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > 24 && Date.now() - moved > 900) go(e.deltaY > 0 ? 1 : -1); }, { passive: true });
document.addEventListener('keydown', e => {
  if (!open || e.target.closest?.('input, textarea, dialog')) return;
  const step = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[e.key];
  if (step) { e.preventDefault(); go(step); } else if (e.key === 'Escape') { away = true; draw(); }
});

// ---------- together ----------
$('#reelsReacts').append(...['❤️', '😂', '🔥', '😮'].map(e => btn('', e, () => socket.emit('react', { emoji: e, at: null }), { aria: `React with ${e}` })));
/** A reaction rises from whoever sent it. When there's no room for bars beside the reel, it rises in the panel with their name. */
on('react:seen', ({ pid, name, emoji }) => {
  if (!open) return;
  const li = sides.flatMap(ul => [...ul.children]).find(x => x.dataset.pid === pid);
  if (!li?.offsetParent) return floatReaction($('#reelsFloats'), emoji, pid === S.myPid ? 'You' : name);
  const e = el('span', 'pop', emoji);
  li.append(e);
  setTimeout(() => e.remove(), 1700);
  if (!calm()) li.animate([{ transform: 'none' }, { transform: 'translateY(-14px)', offset: 0.3 }, { transform: 'none' }], { duration: 560, easing: 'cubic-bezier(.2, .9, .25, 1)' });
});
let quiet = 0;
on('chat:message', ({ m, history }) => {
  if (!open || history || (m.system && m.kind !== 'join') || pidBlocked(m.pid)) return;
  const who = el('b', null, m.system ? '' : `${m.pid === S.myPid ? 'You' : m.name} `);
  if (!m.system) who.style.color = nameColor(m);
  $('#reelsLine').replaceChildren(who, m.text.length > 140 ? `${m.text.slice(0, 138)}…` : m.text);
  clearTimeout(quiet);
  quiet = setTimeout(() => $('#reelsLine').replaceChildren(), 7000);
});
$('#reelsSay').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('#reelsText').value.trim();
  if (!text) return;
  $('#reelsText').value = '';
  if (reelLink(text)) emit('reels:share', reelLink(text)); else emit('chat:say', text);
});
/** For the tests: how far this screen is from where everybody should be, in seconds. */
window.__jam.reels = () => (open && now() ? { id: shown, ref: now().now.ref, src: now().now.src, at: yt?.getCurrentTime?.() ?? 0, should: place(), playing: yt?.getPlayerState?.() === 1 } : null);

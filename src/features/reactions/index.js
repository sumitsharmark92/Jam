// Reactions to the song. Four of them fill the whole room, for everyone at the same moment: flames, confetti, phone lights
// and hearts. The others rise from the bar of whoever sent them. Each song keeps its count.
// Sends: react:seen ({ pid, name, emoji, big }). Listens: render, react:again (an old one, at its second of the song)
import './reactions.css';
import { $, $$, btn, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { socket } from '../../core/socket.js';
import { floatReaction } from '../../ui/effects.js';
import { nowPlaying, position } from '../../engine/index.js';
import { effect } from '../scene/index.js';
import { pidBlocked } from '../safety/index.js';

const ALL = [['🔥', 'Flames'], ['🎉', 'Confetti'], ['🔦', 'Phone lights'], ['❤️', 'Love it'], ['😂', 'Funny'], ['😮', 'Wow'], ['😢', 'Sad'], ['💃', 'Dance']];
const EFFECT = { '🔥': 'fire', '🎉': 'paper', '🔦': 'phones', '❤️': 'love' };
let counts = {};
/** Says which second of the song it's for: the one this person just heard. */
export const react = emoji => socket.emit('react', { emoji, at: nowPlaying()?.duration ? Math.round(position() * 10) / 10 : null });

// ---------- the tray above the keys ----------
const tray = $('#reacts'), key = $('#reactBtn');
tray.append(...ALL.map(([e, name]) => { const b = btn('', e, () => react(e), { aria: name }); b.dataset.e = e; b.append(el('span', 'num')); return b; }));
function open(yes) { tray.hidden = !yes; key.setAttribute('aria-expanded', String(yes)); if (yes) tray.firstChild.focus({ preventScroll: true }); }
key.onclick = () => open(tray.hidden);
document.addEventListener('pointerdown', e => { if (!tray.hidden && !tray.contains(e.target) && !key.contains(e.target)) open(false); });
tray.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); open(false); key.focus({ preventScroll: true }); } });
const draw = () => $$('#reacts [data-e]').forEach((b, i) => {
  const n = counts[b.dataset.e] ? String(Math.min(999, counts[b.dataset.e])) : '', name = ALL[i][1];
  setText(b.lastChild, n);
  b.setAttribute('aria-label', n ? `${name}, ${n}` : name);
});

// ---------- what everybody sees ----------
function show({ emoji, pid, name }) {
  if (EFFECT[emoji]) effect(EFFECT[emoji]);
  emit('react:seen', { pid, name, emoji, big: !!EFFECT[emoji] && emoji !== '❤️' });
  if ($('#filmFloats').offsetParent) floatReaction($('#filmFloats'), emoji, pid === S.myPid ? 'You' : name); // a film over the whole screen
}
socket.on('react', ({ emoji, name, pid, count, id }) => {
  if (!pidBlocked(pid)) show({ emoji, pid, name });
  if (id != null && id === S.room?.media?.id) { counts[emoji] = count; draw(); }
});
on('react:again', ({ emoji, by }) => show({ emoji, name: by, pid: S.room?.users.find(u => u.name === by)?.pid || '' }));
on('render', () => { counts = { ...(S.room.songReactions || {}) }; draw(); });

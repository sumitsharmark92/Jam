// Reactions to the song. Four of them move the whole hall, for everyone at the same moment: flames, confetti, phone lights
// and a red wash. The others rise from the head of whoever sent them. Each song keeps its count.
// Sends: react:seen ({ pid, name, emoji, big }). Listens: render, react:again (an old one, at its second of the song)
import './reactions.css';
import { $, $$, btn, el, icon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { socket } from '../../core/socket.js';
import { floatReaction } from '../../ui/effects.js';
import { nowPlaying, position } from '../../engine/index.js';
import { effect } from '../scene/index.js';
import { pidBlocked } from '../safety/index.js';

const BIG = [['🔥', 'Flames', 'flame', 'fire'], ['🎉', 'Confetti', 'paper', 'paper'], ['🔦', 'Phone lights', 'torch', 'phones']];
const SMALL = [['❤️', 'Love it'], ['😂', 'Funny'], ['😮', 'Wow'], ['😢', 'Sad'], ['💃', 'Dance']];
const EFFECT = { ...Object.fromEntries(BIG.map(b => [b[0], b[3]])), '❤️': 'love' };
let counts = {};
/** Says which second of the song it's for: the one this person just heard. */
export const react = emoji => socket.emit('react', { emoji, at: nowPlaying()?.duration ? Math.round(position() * 10) / 10 : null });

// ---------- the buttons ----------
const more = btn('', '', () => open(quick.hidden), { icon: 'smile', aria: 'More reactions' });
const quick = el('div', 'quick', ...SMALL.map(([e, name]) => { const b = btn('', e, () => { react(e); open(false); }, { aria: name }); b.dataset.e = e; return b; }));
quick.hidden = true;
more.setAttribute('aria-expanded', 'false');
$('#reacts').append(...BIG.map(([e, name, ic]) => { const b = btn('', '', () => react(e), { aria: name }); b.dataset.e = e; b.append(icon(ic), el('span', 'num')); return b; }), more, quick);
function open(yes) { quick.hidden = !yes; more.setAttribute('aria-expanded', String(yes)); if (yes) quick.firstChild.focus({ preventScroll: true }); }
document.addEventListener('pointerdown', e => { if (!quick.hidden && !quick.contains(e.target) && !more.contains(e.target)) open(false); });
quick.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); open(false); more.focus({ preventScroll: true }); } });
const draw = () => $$('#reacts > [data-e]').forEach(b => {
  const n = counts[b.dataset.e] ? String(Math.min(999, counts[b.dataset.e])) : '', name = BIG.find(r => r[0] === b.dataset.e)[1];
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

// ---------- a word to everybody, without opening the chat ----------
$('#sayForm').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('#sayInput').value.trim();
  if (!text) return;
  $('#sayInput').value = '';
  typing();
  emit('chat:say', text);
});
const typing = () => $('#sayForm').classList.toggle('typing', !!$('#sayInput').value.trim());
$('#sayInput').addEventListener('input', typing);

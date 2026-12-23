// Reactions to the song: they rise over the player for everyone, with a count for this song.
// Listens: render
import { $, $$, btn, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { socket } from '../../core/socket.js';
import { floatReaction } from '../../ui/effects.js';
import { nowPlaying, position } from '../../engine/index.js';
import { pidBlocked } from '../safety/index.js';

const REACTIONS = [['❤️', 'Love it'], ['🔥', 'Fire'], ['😂', 'Funny'], ['😮', 'Wow'], ['😢', 'Sad'], ['💃', 'Dance']];
let counts = {};
/** Says which second of the song it's for: the one this person just heard. */
export const react = emoji => socket.emit('react', { emoji, at: nowPlaying()?.duration ? Math.round(position() * 10) / 10 : null });
$('#reacts').append(...REACTIONS.map(([e, name]) => { const b = btn('', e, () => react(e), { aria: name }); b.dataset.e = e; b.append(el('span')); return b; }));
const draw = () => $$('#reacts button').forEach(b => {
  const n = counts[b.dataset.e] ? String(Math.min(999, counts[b.dataset.e])) : '', name = REACTIONS.find(r => r[0] === b.dataset.e)[1];
  setText(b.querySelector('span'), n);
  b.setAttribute('aria-label', n ? `${name}, ${n}` : name);
});
socket.on('react', ({ emoji, name, pid, count, id }) => {
  if (!pidBlocked(pid)) for (const layer of [$('#floats'), $('#bigFloats'), $('#filmFloats')]) if (layer?.offsetParent) floatReaction(layer, emoji, pid === S.myPid ? 'You' : name);
  if (id != null && id === S.room?.media?.id) { counts[emoji] = count; draw(); }
});
on('render', () => { counts = { ...(S.room.songReactions || {}) }; draw(); });

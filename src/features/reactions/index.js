// Reactions to the song: they rise over the player for everyone, with a count for this song.
// Listens: render
import { $, $$, btn, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { socket } from '../../core/socket.js';
import { floatReaction } from '../../ui/effects.js';

const REACTIONS = [['❤️', 'Love it'], ['🔥', 'Fire'], ['😂', 'Funny'], ['😮', 'Wow'], ['😢', 'Sad'], ['💃', 'Dance']];
let counts = {};
$('#reacts').append(...REACTIONS.map(([e, name]) => { const b = btn('', e, () => socket.emit('react', { emoji: e }), { aria: name }); b.dataset.e = e; b.append(el('span')); return b; }));
const draw = () => $$('#reacts button').forEach(b => setText(b.querySelector('span'), counts[b.dataset.e] ? String(Math.min(999, counts[b.dataset.e])) : ''));
socket.on('react', ({ emoji, name, pid, count, id }) => {
  for (const layer of [$('#floats'), $('#bigFloats')]) if (layer?.offsetParent) floatReaction(layer, emoji, pid === S.myPid ? 'You' : name);
  if (id != null && id === S.room?.media?.id) { counts[emoji] = count; draw(); }
});
on('render', () => { counts = { ...(S.room.songReactions || {}) }; draw(); });

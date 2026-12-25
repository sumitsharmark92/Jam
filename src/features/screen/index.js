// The "Screen" tab: everything that can take the big screen besides the song, and what else a room can do together.
// Listens: render
import './screen.css';
import { $, btn, el, icon } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, can, gameRunning } from '../../core/state.js';
import { closeSheet, go, phone } from '../../core/views.js';
import { changed } from '../../utils/changed.js';
import { endShow, startShow } from '../show/index.js';

const away = run => () => { if (phone.matches) closeSheet(); setTimeout(run, phone.matches ? 60 : 0); };
function tiles() {
  const boss = S.isCtl, live = S.room.show;
  return [
    can('add') && ['film', 'A film we all have', 'night', () => emit('film:open')],
    can('skip') && !S.offline && ['reels', 'Reels together', 'party', away(() => emit('reels:open'))],
    can('add') && !S.offline && ['youtube', 'A YouTube video', 'late', () => { go('search'); $('#searchKinds [data-kind="videos"]').click(); $('#searchInput').focus({ preventScroll: true }); }],
    ['dance', 'Dance floor', 'rain', away(() => emit('floor:open'))],
    (boss || S.room.loud) && ['speaker', 'All phones, one speaker', 'late', away(() => emit('loud:open'))],
    boss && ['mic', live ? 'End the radio show' : 'Host a radio show', 'morning', live ? endShow : startShow],
    ['big', 'Show it on a TV', 'night', away(() => emit('big:toggle'))],
  ].filter(Boolean);
}
on('render', () => {
  $('#onScreen').hidden = gameRunning();
  if (!changed('tiles', [S.isCtl, can('add'), can('skip'), !!S.room.show, !!S.room.loud, S.offline])) return;
  $('#screenTiles').replaceChildren(...tiles().map(([ic, name, pic, run]) => { const b = btn('screen-tile', '', run); b.style.backgroundImage = `url(/stage/mood-${pic}.webp)`; b.append(icon(ic), el('b', null, name)); return el('li', null, b); }));
});

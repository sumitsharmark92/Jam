// "More": everything a room can do besides playing songs. What friends do together comes first, then what this phone can do, then
// the room itself. Plain rows, one under the other, and each says in a few words what it is.
// Listens: render, engine:change, video:keep, game:setup (opens the page that sets up a game), tab:change, room:left
import './more.css';
import { $, btn, el, icon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, can } from '../../core/state.js';
import { closeSheet, go } from '../../core/views.js';
import { changed } from '../../utils/changed.js';
import { inOneMeetApp, keepYouTubeOnScreen } from '../../engine/background.js';
import { nowPlaying, position, stopForMe } from '../../engine/index.js';
import { askToLeave } from '../room/index.js';
import { canReport } from '../safety/index.js';
import { panelVisible, showTab } from '../shell/index.js';
import { endShow, startShow } from '../show/index.js';

const share = $('#shareBtn'); // stays the same key all the time: features/share looks after it
/** What takes the whole screen needs the panel out of its way first. */
const away = run => () => { closeSheet(); setTimeout(run, 60); };

/** An icon, its name, what it is, and what it does. */
function together() {
  const boss = S.isCtl, live = S.room.show;
  return [
    can('skip') && !S.offline && ['reels', 'Reels together', 'One swipe moves everyone', away(() => emit('reels:open'))],
    can('games') && !S.room.game && ['game', 'Guess the song', 'Who knows it first?', () => emit('game:setup')],
    can('add') && ['film', 'Watch a film together', 'Everyone plays their own copy', () => emit('film:open')],
    can('add') && !S.offline && S.room.settings.source !== 'audio' && ['youtube', 'A YouTube video', 'Find one, or paste its link. Screens have to stay on', () => { go('search'); $('#searchKinds [data-kind="videos"]').click(); $('#searchInput').focus({ preventScroll: true }); }],
    ['dance', 'Dance floor', 'Everybody moves to the beat', away(() => emit('floor:open'))],
    (boss || S.room.loud) && ['speaker', 'Loud mode', 'All phones as one speaker', away(() => emit('loud:open'))],
    ['big', 'Big screen', 'The room for a TV or laptop', away(() => emit('big:toggle'))],
    boss && ['mic', live ? 'End the show' : 'Go on air', live ? 'You’re on air' : 'Talk between the songs', live ? endShow : startShow],
    boss && !S.offline && !$('#inviteCall').hidden && ['bell', 'Call people back', 'Tell those who left and want to know', () => emit('call:open')],
  ].filter(Boolean);
}
function rest() {
  const m = nowPlaying();
  return [
    ['device', 'Listening options', 'Bluetooth late, sleep timer, this phone as a remote', () => emit('listening:open')],
    inOneMeetApp() && m?.type === 'youtube' && m.videoId && ['screen', 'Keep this video if I switch apps', 'In a small window', away(keepVideo)],
    ['recap', 'Room recap', 'What you played and who brought it', () => emit('recap:open')],
    canReport() && S.role !== 'owner' && ['flag', 'Report this room', '', () => emit('report:open', { kind: 'room', name: S.room.name })],
    ['leave', 'Leave room', '', askToLeave, true],
  ].filter(Boolean);
}
const row = ([ic, name, note, run, danger]) => { const b = btn(danger ? 'danger' : '', '', run); b.append(icon(ic), el('span', 'grow', el('b', null, name), note ? el('span', 'line', note) : null)); return b; };
function keepVideo() {
  const item = nowPlaying();
  if (!item?.videoId) return;
  const at = position();
  stopForMe('me');
  keepYouTubeOnScreen(item.videoId, at);
}
function draw() {
  if (!S.room) return;
  const a = together(), b = rest();
  if (!changed('more', [a.map(r => [r[1], r[2]]), b.map(r => r[1]), S.isCtl, nowPlaying()?.videoId])) return;
  setText($('#moreSettings b'), S.isCtl ? 'Room settings' : 'Settings');
  setText($('#moreSettings .line'), S.isCtl ? 'Who may do what, the room’s name and colour, and yours' : 'For this phone');
  $('#moreTogether').replaceChildren(share, ...a.map(row));
  $('#moreRows').replaceChildren($('#moreSettings'), ...b.map(row));
}
on('render', draw);
on('engine:change', draw);
on('video:keep', keepVideo);
$('#moreSettings').onclick = () => emit('settings:open');

// ---------- one step further: setting up a game ----------
function page(game) {
  $('#moreBox').hidden = game;
  $('#gameSetup').hidden = !game;
}
on('game:setup', () => { showTab('play'); if (S.room?.game) return; page(true); $('#panel-play').scrollTop = 0; $('#gameBack').focus({ preventScroll: true }); });
$('#gameBack').onclick = () => { page(false); $('#panel-play').scrollTop = 0; };
on('tab:change', name => { if (name === 'play' && $('#gameSetup').hidden) $('#panel-play').scrollTop = 0; if (!panelVisible('play')) page(false); });
on('room:left', () => page(false));

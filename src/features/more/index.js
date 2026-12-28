// The "More" tab: everything a room can do besides playing songs. What friends do together comes first, on large tiles that
// say what they are; the rest follows as a list. On a phone it's the last button of the bar at the bottom.
// Listens: render, engine:change, video:keep, game:setup (opens the page that sets up a game), tab:change, room:left
import './more.css';
import { $, btn, el, icon } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, can } from '../../core/state.js';
import { closeSheet, go, phone } from '../../core/views.js';
import { changed } from '../../utils/changed.js';
import { inOneMeetApp, keepYouTubeOnScreen } from '../../engine/background.js';
import { nowPlaying, position, stopForMe } from '../../engine/index.js';
import { askToLeave } from '../room/index.js';
import { canReport } from '../safety/index.js';
import { showTab } from '../shell/index.js';
import { endShow, startShow } from '../show/index.js';

const share = $('#shareBtn').parentElement; // stays the same button all the time: features/share looks after it
/** What takes the whole screen needs the sheet out of its way first. */
const away = run => () => { if (phone.matches) closeSheet(); setTimeout(run, phone.matches ? 60 : 0); };

/** icon, name, what it is, its light, what it does */
function tiles() {
  const boss = S.isCtl, live = S.room.show;
  return [
    can('skip') && !S.offline && ['reels', 'Reels together', 'One swipe moves everyone', '#ff2fb0', away(() => emit('reels:open'))],
    can('games') && !S.room.game && ['game', 'Guess the song', 'Who knows it first?', '#2df04a', () => emit('game:setup')],
    can('add') && ['film', 'Watch a film together', 'Everyone plays their own copy', '#ff7a10', () => emit('film:open')],
    can('add') && !S.offline && ['youtube', 'A YouTube video', 'Find one, or paste its link', '#ff2a36', () => { go('search'); $('#searchKinds [data-kind="videos"]').click(); $('#searchInput').focus({ preventScroll: true }); }],
    ['dance', 'Dance floor', 'Everybody moves to the beat', '#9a52ff', away(() => emit('floor:open'))],
    (boss || S.room.loud) && ['speaker', 'Loud mode', 'All phones as one speaker', '#fff0dc', away(() => emit('loud:open'))],
    ['big', 'Big screen', 'The room for a TV or laptop', '#12c4ff', away(() => emit('big:toggle'))],
    boss && ['mic', live ? 'End the show' : 'Go on air', live ? 'You’re on air' : 'Talk between the songs', '#ff2a36', live ? endShow : startShow],
    boss && !S.offline && !$('#inviteCall').hidden && ['bell', 'Call people back', 'Tell those who left', '#2f6bff', () => emit('call:open')],
  ].filter(Boolean);
}
function rows() {
  const m = nowPlaying();
  return [
    ['device', 'Listening options', 'Sleep timer, sound, this phone as a remote', () => emit('listening:open')],
    inOneMeetApp() && m?.type === 'youtube' && m.videoId && ['screen', 'Keep this video if I switch apps', 'In a small window', away(keepVideo)],
    ['recap', 'Room recap', 'What you played and who brought it', () => emit('recap:open')],
    canReport() && S.role !== 'owner' && ['flag', 'Report this room', '', () => emit('report:open', { kind: 'room', name: S.room.name })],
    ['leave', 'Leave room', '', askToLeave, true],
  ].filter(Boolean);
}
function keepVideo() {
  const item = nowPlaying();
  if (!item?.videoId) return;
  const at = position();
  stopForMe('me');
  keepYouTubeOnScreen(item.videoId, at);
}
function draw() {
  if (!S.room) return;
  const m = nowPlaying(), list = tiles(), rest = rows();
  if (!changed('more', [list.map(t => [t[1], t[2]]), rest.map(r => r[1]), S.isCtl, m?.type, m?.videoId])) return;
  $('#moreSettings').lastChild.textContent = S.isCtl ? 'Room settings' : 'Settings';
  $('#moreTiles').replaceChildren(share, ...list.map(([ic, name, note, light, run]) => { const b = btn('tile', '', run); b.style.setProperty('--tile', light); b.append(icon(ic), el('b', null, name), el('span', null, note)); return el('li', null, b); }));
  $('#moreRows').replaceChildren(...rest.map(([ic, name, note, run, danger]) => { const b = btn(`more-row${danger ? ' danger' : ''}`, '', run); b.append(icon(ic), el('span', 'grow', el('b', null, name), note ? el('small', null, note) : null)); return el('li', null, b); }));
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
on('tab:change', name => { if (name === 'play' && $('#gameSetup').hidden) $('#panel-play').scrollTop = 0; if (name !== 'play' || (phone.matches && !document.body.classList.contains('sheet'))) page(false); });
on('room:left', () => page(false));

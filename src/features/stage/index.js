// The stage: the cover, video or game, the song's name, and the buttons under it.
// Sends: video:keep. Listens: render, engine:change, engine:failed, tick, file:progress, tab:show
import './stage.css';
import { $, btn, el, icon, setIcon, setText } from '../../ui/dom.js';
import { fitTitle } from '../../ui/fit.js';
import { peel } from '../scene/index.js';
import { on, emit } from '../../core/bus.js';
import { S, can, gameRunning, people, waiting } from '../../core/state.js';
import { ask, reply } from '../../core/socket.js';
import { go } from '../../core/views.js';
import { toast } from '../../ui/toast.js';
import { changed } from '../../utils/changed.js';
import { inOneMeetApp } from '../../engine/background.js';
import { isPhone } from '../../utils/links.js';
import { store } from '../../utils/storage.js';
import { ownFile } from '../../utils/media.js';
import { getCopy } from '../../engine/copies.js';
import { canSetVolume, failed, goLive, isPlaying, listening, local, needsTap, nowPlaying, pressNext, pressPlay, pressPrevious, setVolume, toggleMute } from '../../engine/index.js';
import { fileProgress, getFile } from '../../engine/files.js';
import { react } from '../reactions/index.js';
import { showTab } from '../shell/index.js';
import { isLiked, toggleLike } from '../library/store.js';

let failMessage = '';
on('engine:failed', ({ message }) => { failMessage = message; });
on('tab:show', name => showTab(name));

function drawStage(m) {
  const type = m?.hidden || gameRunning() ? 'game' : m?.type === 'youtube' ? 'youtube' : m?.type === 'video' ? 'video' : 'audio';
  const video = type === 'youtube' || type === 'video';
  const screen = document.body.classList.contains('screening'); // someone's screen is on the stage
  $('#roomView').classList.toggle('video', video || screen);
  document.body.classList.toggle('watching', type === 'youtube');
  $('#ytHolder').hidden = type !== 'youtube';
  $('#fileVideo').hidden = type !== 'video' || (m.src === 'copy' && !getCopy(m.ref));
  $('#stageCover').hidden = !(type === 'audio' || (type === 'game' && S.room.game?.status === 'reveal')) || screen || waiting(); // a round is over: there's the song
  $('#gameStage').hidden = type !== 'game' || screen;
  $('#wallBtn').hidden = type !== 'audio' || screen || waiting() || !m;
  $('#door').hidden = type !== 'audio' || screen || waiting() || !!m || !S.room; // nothing on yet: the way in for everybody else
  setText($('#doorWord'), S.offline ? 'Music from this phone' : 'Room code');
  setText($('#doorCode'), S.offline ? '' : S.roomCode);
}

function drawTag(m) {
  const tags = [];
  if (m && !m.hidden) {
    if (m.auto) tags.push(el('span', null, m.group ? 'Picked for all of you' : 'Picked by autoplay')); else if (m.by && people().length > 1) tags.push(el('span', null, `Added by ${m.byPid === S.myPid ? 'you' : m.by}`));
    if (m.live) tags.push(el('span', null, icon('radio'), 'Live radio'));
    if (m.src === 'copy') tags.push(el('span', null, icon('film'), 'Everyone plays their own copy'));
    else if (isPhone) tags.push(m.bg === false ? el('span', null, icon('eye'), 'YouTube needs the screen on') : el('span', null, icon('lock'), 'Plays with your phone locked'));
  }
  $('#nowTag').replaceChildren(...tags);
}

/** One message at a time, the most useful one. Never drawn over a video. */
function notice(m) {
  const n = (text, ...actions) => ({ text, actions: actions.filter(Boolean) });
  if (document.body.classList.contains('offline')) return n(isPlaying() && m?.type !== 'youtube' ? 'No connection. The music keeps going; you’ll catch up when it’s back.' : 'No connection. Reconnecting…');
  if (!m) return null;
  if (needsTap()) return { ...n('The music goes on without you.', btn('btn primary', 'Jump back in', goLive, { icon: 'repeat' })), jump: true };
  if (local.stopped === 'system') return { ...n('Your phone paused the sound.', btn('btn primary', 'Jump back in', goLive, { icon: 'repeat' })), jump: true };
  if (local.stopped) return n('Paused just for you.', btn('btn primary small', 'Join back in', goLive));
  if (local.remote) return n('This device is a remote. Sound comes from the others.', btn('btn small', 'Play here too', () => emit('listening:sound')));
  if (failed()) return n(failMessage || 'This song can’t play here.', can('play') ? btn('btn small', 'Next song', () => ask('media:next').then(reply)) : btn('btn small', 'Vote to skip', () => ask('media:voteSkip').then(reply)));
  if (m.src === 'file' && !getFile(m.ref)) return n(`Getting this song from ${m.by || 'a friend'}… ${Math.round(fileProgress(m.ref) * 100)}%`);
  if (!isPlaying() && !can('play')) return n('The host paused the music.');
  // The one thing people have to know about YouTube, once: and in the app, the way round it.
  if (m.type === 'youtube' && isPhone && isPlaying() && store.get('jam:ythint') !== '1') return n('YouTube stops when you switch apps.', inOneMeetApp() && m.videoId ? btn('btn small', 'Small window', () => emit('video:keep')) : can('play') ? btn('btn small', 'Find another', () => emit('search:songs', m)) : null, btn('icon', '', () => { store.set('jam:ythint', '1'); draw(); }, { icon: 'x', aria: 'Got it' }));
  return null;
}
function drawNotice(m) {
  const n = notice(m);
  $('#notice').hidden = !n;
  $('#notice').classList.toggle('jump', !!n?.jump);
  if (!n || !changed('notice', n.text)) return;
  $('#noticeText').textContent = n.text;
  $('#noticeActions').replaceChildren(...n.actions);
}

function draw() {
  if (!S.room) return;
  const m = nowPlaying(), game = gameRunning();
  drawStage(m);
  const title = game && m?.hidden ? 'Guess the Song' : m ? m.title : waiting() ? S.room.name : 'Pick the first song';
  if (changed('title', title)) { setText($('#nowTitle'), title); fitTitle($('#nowTitle')); }
  setText($('#barTitle'), title);
  setText($('#barBy'), m && !m.hidden ? m.author || S.room.name : S.room.name);
  const by = $('#nowBy');
  if (changed('by', [m?.id, m?.author, m?.hidden, !!m, waiting(), S.room.hostName])) {
    if (!m && waiting()) by.replaceChildren(S.role === 'owner' ? 'Your party' : `Hosted by ${S.room.hostName || 'a friend'}`);
    else if (!m) by.replaceChildren(btn('btn primary', S.offline ? 'Pick songs from this phone' : 'Find music', () => (S.offline ? emit('files:pick') : go('search'))));
    else if (S.room.media?.page && m.id === S.room.media.id && !m.hidden) { const a = el('a', null, m.author || 'Open the original'); a.href = S.room.media.page; a.target = '_blank'; a.rel = 'noopener noreferrer'; by.replaceChildren(a); } else by.replaceChildren(m.hidden ? 'Listen closely' : m.author || '');
  }
  if (changed('tag', [m?.id, m?.hidden, m?.by, people().length, m?.auto])) drawTag(m);
  drawNotice(m);

  const playing = isPlaying() && !local.stopped && !needsTap();
  for (const b of [$('#playBtn'), $('#barPlay')]) {
    setIcon(b, playing ? 'pause' : 'play');
    b.setAttribute('aria-label', playing ? (can('play') ? 'Pause for everyone' : 'Pause just for me') : 'Play');
    b.disabled = !m || (game && S.isCtl && !local.stopped);
  }
  $('#prevBtn').disabled = !m || game;
  $('#nextBtn').disabled = !m || game || (!can('play') && !can('skip'));
  const votes = S.room.skip?.votes || 0;
  $('#nextBtn').setAttribute('aria-label', can('play') ? 'Next song' : `Next: vote to skip${votes ? `, ${votes} of ${S.room.skip.needed}` : ''}`);
  setText($('#skipVotes'), votes ? `${votes}/${S.room.skip.needed}` : '');
  const { repeat } = S.room.settings;
  $('#repeatBtn').setAttribute('aria-pressed', String(repeat !== 'off'));
  $('#repeatBtn').setAttribute('aria-label', { off: 'Repeat: off', all: 'Repeat: the whole queue', one: 'Repeat: this song' }[repeat]);
  $('#repeatOne').hidden = repeat !== 'one';
  $('#optionsPip').hidden = !(local.sleepAt || local.sleepAfterSong || local.remote || local.delay);
  const like = $('#likeBtn'), liked = !!m && isLiked(m);
  like.hidden = !m || !!m.hidden || ownFile(m);
  like.setAttribute('aria-pressed', String(liked));
  like.setAttribute('aria-label', liked ? 'Remove from liked songs' : 'Save to liked songs');

  setIcon($('#muteBtn'), local.muted ? 'mute' : 'volume');
  $('#muteBtn').setAttribute('aria-label', local.muted ? 'Unmute' : 'Mute');
  const v = Math.round((local.muted ? 0 : local.volume) * 100), slider = $('#volume');
  if (document.activeElement !== slider) slider.value = v;
  slider.style.setProperty('--fill', `${v}%`);
}

on('render', draw);
on('engine:change', draw);
on('library:change', draw);
on('file:progress', () => S.room && drawNotice(nowPlaying()));
on('view:change', draw);
on('screen:placed', draw);

// ---------- what I'm doing, for the faces on the line and the People list ----------
let sent = '';
export function reportStatus() {
  if (!S.room) return;
  const status = local.remote ? 'remote' : local.stopped || needsTap() ? 'stopped' : document.hidden ? (listening() || !isPlaying() ? 'pocket' : 'away') : local.muted ? 'muted' : 'listening';
  const position = status === 'stopped' ? Math.round(local.stoppedAt * 10) / 10 : undefined;
  const key = `${S.myId}|${status}|${position}`;
  if (key === sent) return;
  sent = key;
  emit('status:send', { status, position });
}
on('engine:change', reportStatus);
on('render', reportStatus);
document.addEventListener('visibilitychange', () => setTimeout(reportStatus, 400));

// ---------- buttons ----------
$('#playBtn').onclick = $('#barPlay').onclick = pressPlay;
$('#prevBtn').onclick = () => pressPrevious().then(reply);
$('#nextBtn').onclick = async () => { const r = await pressNext(); if (!r?.ok) return reply(r); if (!can('play')) toast(r.voted ? 'You voted to skip' : 'Vote taken back'); };
$('#repeatBtn').onclick = () => {
  const next = { off: 'all', all: 'one', one: 'off' }[S.room.settings.repeat];
  ask('room:settings', { repeat: next }).then(r => (r.ok ? toast({ off: 'Repeat is off', all: 'Repeating the whole queue', one: 'Repeating this song' }[next]) : reply(r)));
};
$('#optionsBtn').onclick = () => emit('listening:open');
$('#shareSongBtn').onclick = $('#addBtn').onclick = () => (S.offline ? emit('files:pick') : go('search'));
$('#chatBtn').onclick = () => showTab('chat');
$('#queueBtn').onclick = () => showTab('queue');
$('#peopleBtn').onclick = () => showTab('people');
$('#roomMenuBtn').onclick = () => showTab('play');
$('#likeBtn').onclick = () => { const m = nowPlaying(); if (m) toast(toggleLike({ ...m, art: m.art }) ? 'Saved to your liked songs' : 'Removed from liked songs'); };
$('#volumeBox').hidden = !canSetVolume;
$('#volume').oninput = e => setVolume(e.target.value / 100);
$('#muteBtn').onclick = toggleMute;
on('player:toggle', pressPlay);

// ---------- the cover under your finger: swipe for the next song, tap to see all of it, two taps for a heart ----------
const wall = $('#wallBtn');
let grip = null, once = 0;
function whole(yes) {
  $('#hall').classList.toggle('whole', yes);
  wall.setAttribute('aria-label', yes ? 'Fill the top with the cover' : 'Show the whole cover');
}
whole(store.get('jam:cover') === 'whole');
wall.addEventListener('pointerdown', e => {
  if (!e.isPrimary) return;
  grip = { x: e.clientX, by: 0, w: wall.clientWidth, peel: null };
  const next = can('play') && [...S.room.queue, ...S.room.auto].find(q => q.id !== nowPlaying()?.id);
  if (next) grip.peel = peel(next);
  wall.setPointerCapture(e.pointerId);
});
wall.addEventListener('pointermove', e => { if (grip) { grip.by = e.clientX - grip.x; grip.peel?.to(Math.max(0, Math.min(0.96, -grip.by / grip.w))); } });
const letGo = async e => {
  if (!grip) return;
  const { by, w, peel: p } = grip;
  grip = null;
  if (e.type !== 'pointerup' || Math.abs(by) < 9) { p?.back(); if (e.type === 'pointerup') wall.dataset.swiped = ''; return; }
  wall.dataset.swiped = '1'; // the click that follows is no tap
  if (by < -w * 0.22) { const r = await pressNext(); if (!r?.ok) { p?.back(); return reply(r); } if (!can('play')) toast(r.voted ? 'You voted to skip' : 'Vote taken back'); return; }
  p?.back();
  if (by > w * 0.22 && can('play')) pressPrevious().then(reply);
};
wall.addEventListener('pointerup', letGo);
wall.addEventListener('pointercancel', letGo);
wall.addEventListener('click', () => {
  if (wall.dataset.swiped) { wall.dataset.swiped = ''; return; }
  if (once) { clearTimeout(once); once = 0; return react('❤️'); }
  once = setTimeout(() => { once = 0; const yes = !$('#hall').classList.contains('whole'); store.set('jam:cover', yes ? 'whole' : 'full'); whole(yes); }, 260);
});
let tip;
/** A line over the cover that goes by itself. */
function hint(text, ms = 4500) { setText($('#wallTip'), text); $('#wallTip').classList.add('on'); clearTimeout(tip); tip = setTimeout(() => $('#wallTip').classList.remove('on'), ms); }
on('room:entered', () => { if (store.get('jam:swipehint') === '1') return; setTimeout(() => { if (can('play') && !wall.hidden && nowPlaying() && wall.offsetParent) { store.set('jam:swipehint', '1'); hint('Swipe the cover for the next song'); } }, 6000); });

// The song's name is measured, so it has to be measured again when its place changes.
new ResizeObserver(() => fitTitle($('#nowTitle'))).observe($('.now-text'));
document.fonts?.ready.then(() => fitTitle($('#nowTitle')));

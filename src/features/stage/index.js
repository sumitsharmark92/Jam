// The stage: the cover, video or game, the song's name, and the buttons under it.
// Listens: render, engine:change, engine:failed, tick, file:progress, tab:show
import './stage.css';
import { $, btn, el, icon, setIcon, setText } from '../../ui/dom.js';
import { peel } from '../scene/index.js';
import { on, emit } from '../../core/bus.js';
import { S, can, gameRunning, people, waiting } from '../../core/state.js';
import { ask, reply } from '../../core/socket.js';
import { go } from '../../core/views.js';
import { paintCover } from '../../ui/art.js';
import { toast } from '../../ui/toast.js';
import { changed } from '../../utils/changed.js';
import { awayOn } from '../../engine/away.js';
import { isPhone } from '../../utils/links.js';
import { store } from '../../utils/storage.js';
import { ownFile } from '../../utils/media.js';
import { getCopy } from '../../engine/copies.js';
import { canSetVolume, failed, goLive, isPlaying, listening, local, needsTap, nowPlaying, pressNext, pressPlay, pressPrevious, setVolume, toggleMute } from '../../engine/index.js';
import { fileProgress, getFile } from '../../engine/files.js';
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
  $('#stageCover').hidden = type !== 'audio' || screen || waiting();
  $('#gameStage').hidden = type !== 'game' || screen;
  $('#stageCover').classList.toggle('blank', !m);
  $('#wallBtn').hidden = type !== 'audio' || screen || waiting();
  if (type !== 'audio') return;
  if (m) paintCover($('#stageCover'), m, { big: true, lazy: false });
  else $('#stageCover').replaceChildren(el('span', 'wall-code', el('span', null, 'Friends, come in'), el('b', 'led', S.offline ? 'Hello' : S.roomCode))); // nothing on yet: the way in for everybody else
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
  if (failed()) return n(failMessage || 'This song can’t play here.', S.isCtl ? btn('btn small', 'Next song', () => ask('media:next').then(reply)) : btn('btn small', 'Vote to skip', () => ask('media:voteSkip').then(reply)));
  if (m.src === 'file' && !getFile(m.ref)) return n(`Getting this song from ${m.by || 'a friend'}… ${Math.round(fileProgress(m.ref) * 100)}%`);
  if (!isPlaying() && !S.isCtl) return n('Paused by the host.');
  if (m.type === 'youtube' && isPhone && isPlaying() && store.get('jam:ythint') !== '1') return n(awayOn() ? 'YouTube stops when you switch apps. OneMeet plays other music until you’re back.' : 'YouTube stops when you switch apps or lock the phone. Songs and radio play on.', S.isCtl ? btn('btn small', 'Find one that plays on', () => emit('search:songs', m)) : null, btn('btn small', 'Got it', () => { store.set('jam:ythint', '1'); draw(); }));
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
  setText($('#nowTitle'), title);
  setText($('#barTitle'), title);
  setText($('#barBy'), m && !m.hidden ? m.author || S.room.name : S.room.name);
  $('#nowTitle').style.setProperty('--longest', Math.max(...title.split(/[\s-]+/).map(w => w.length), 5));
  $('#nowTitle').style.setProperty('--scale', title.length > 26 ? Math.max(0.5, Math.sqrt(26 / title.length)).toFixed(2) : 1); // long titles get smaller letters, not more lines
  const by = $('#nowBy');
  if (changed('by', [m?.id, m?.author, m?.hidden, !!m, waiting(), S.room.hostName])) {
    if (!m && waiting()) by.replaceChildren(S.role === 'owner' ? 'Your party' : `Hosted by ${S.room.hostName || 'a friend'}`);
    else if (!m) by.replaceChildren(btn('btn primary', S.offline ? 'Pick songs from this phone' : 'Find music', () => (S.offline ? emit('files:pick') : go('search'))));
    else if (S.room.media?.page && m.id === S.room.media.id && !m.hidden) { const a = el('a', null, m.author || 'Open the original'); a.href = S.room.media.page; a.target = '_blank'; a.rel = 'noopener noreferrer'; by.replaceChildren(a); } else by.replaceChildren(m.hidden ? 'Listen closely' : m.author || '');
  }
  if (changed('tag', [m?.id, m?.hidden, m?.by, people().length, m?.auto])) drawTag(m);
  drawNotice(m);

  const playing = isPlaying() && !local.stopped && !needsTap();
  setIcon($('#playBtn'), playing ? 'pause' : 'play');
  $('#playBtn').setAttribute('aria-label', playing ? (S.isCtl ? 'Pause for everyone' : 'Pause just for me') : 'Play');
  $('#playBtn').disabled = !m || (game && S.isCtl && !local.stopped);
  $('#prevBtn').disabled = !m || game;
  $('#nextBtn').disabled = !m || game || (!S.isCtl && !can('skip'));
  const votes = S.room.skip?.votes || 0;
  $('#nextBtn').setAttribute('aria-label', S.isCtl ? 'Next song' : `Next: vote to skip${votes ? `, ${votes} of ${S.room.skip.needed}` : ''}`);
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
$('#playBtn').onclick = pressPlay;
$('#prevBtn').onclick = () => pressPrevious().then(reply);
$('#nextBtn').onclick = async () => { const r = await pressNext(); if (!r?.ok) return reply(r); if (!S.isCtl) toast(r.voted ? 'You voted to skip' : 'Vote taken back'); };
$('#repeatBtn').onclick = () => {
  const next = { off: 'all', all: 'one', one: 'off' }[S.room.settings.repeat];
  ask('room:settings', { repeat: next }).then(r => (r.ok ? toast({ off: 'Repeat is off', all: 'Repeating the whole queue', one: 'Repeating this song' }[next]) : reply(r)));
};
$('#optionsBtn').onclick = () => emit('listening:open');
$('#shareSongBtn').onclick = () => (S.offline ? emit('files:pick') : go('search'));
$('#chatBtn').onclick = () => showTab('chat');
$('#queueBtn').onclick = () => showTab('queue');
$('#likeBtn').onclick = () => { const m = nowPlaying(); if (m) toast(toggleLike({ ...m, art: m.art }) ? 'Saved to your liked songs' : 'Removed from liked songs'); };
$('#volumeBox').hidden = !canSetVolume;
$('#volume').oninput = e => setVolume(e.target.value / 100);
$('#muteBtn').onclick = toggleMute;
on('player:toggle', pressPlay);

// ---------- the big screen under your finger: swipe for the next song, tap for what else can hang there ----------
const wall = $('#wallBtn');
let grip = null;
wall.addEventListener('pointerdown', e => {
  if (!e.isPrimary) return;
  grip = { x: e.clientX, by: 0, w: wall.clientWidth, peel: null };
  const next = S.isCtl && [...S.room.queue, ...S.room.auto].find(q => q.id !== nowPlaying()?.id);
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
  if (by < -w * 0.22) { const r = await pressNext(); if (!r?.ok) { p?.back(); return reply(r); } if (!S.isCtl) toast(r.voted ? 'You voted to skip' : 'Vote taken back'); return; }
  p?.back();
  if (by > w * 0.22 && S.isCtl) pressPrevious().then(reply);
};
wall.addEventListener('pointerup', letGo);
wall.addEventListener('pointercancel', letGo);
wall.addEventListener('click', () => { if (wall.dataset.swiped) { wall.dataset.swiped = ''; return; } showTab('play'); });
let tip;
/** A line under the big screen that goes by itself. */
function hint(text, ms = 4500) { setText($('#wallTip'), text); $('#wallTip').classList.add('on'); clearTimeout(tip); tip = setTimeout(() => $('#wallTip').classList.remove('on'), ms); }
on('room:entered', () => { if (store.get('jam:swipehint') === '1') return; setTimeout(() => { if (S.isCtl && !wall.hidden && nowPlaying() && wall.offsetParent) { store.set('jam:swipehint', '1'); hint('Swipe the big screen for the next song'); } }, 6000); });

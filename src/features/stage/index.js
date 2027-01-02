// The song: its name, its sleeve, and the keys. A video, a shared screen or a game takes the place above the people.
//
// Two keys pause, and they can't be taken for each other: "Everyone" is the large one and moves the room's clock, "Just me" is an
// outline beside the song and only ever stops this phone. Whoever may not pause the room has one key, "Just me".
// Sends: video:keep, hall:move (the sleeve was opened or put back), status:send, swap:open. Listens: render, engine:change, engine:failed,
//        file:progress, library:change, view:change, screen:placed, room:opening, room:left
import './stage.css';
import { $, btn, el, setIcon, setText } from '../../ui/dom.js';
import { paintCover } from '../../ui/art.js';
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
import { fileVideo } from '../../engine/video.js';
import { lacks, phonesOf } from '../../../shared/phones.js';
import { again, amOut, canSetVolume, failed, goLive, heldBack, isPlaying, listening, local, needsTap, nowPlaying, pressEveryone, pressMe, pressNext, pressPrevious, setVolume, toggleMute } from '../../engine/index.js';
import { fileProgress, getFile } from '../../engine/files.js';
import { react } from '../reactions/index.js';
import { isLiked, toggleLike } from '../library/store.js';

let trouble = { message: '', why: '' };
on('engine:failed', e => { trouble = e; });

let whole = false; // the sleeve is open: all of it, where the people stand
function drawStage(m) {
  const type = m?.hidden || gameRunning() ? 'game' : m?.type === 'youtube' ? 'youtube' : m?.type === 'video' ? 'video' : 'audio';
  const video = type === 'youtube' || type === 'video';
  const screen = document.body.classList.contains('screening'); // someone's screen is on the stage
  const plain = type === 'audio' && !screen && !waiting() && !!m;
  if (!plain) whole = false;
  $('#roomView').classList.toggle('video', video || screen);
  document.body.classList.toggle('watching', type === 'youtube');
  document.body.classList.toggle('gaming', type === 'game' && !screen);
  $('#ytHolder').hidden = type !== 'youtube';
  const shown = type === 'video' && !(m.src === 'copy' && !getCopy(m.ref));
  if (shown !== fileVideo.isConnected) { if (shown) $('#ytHolder').after(fileVideo); else fileVideo.remove(); }
  $('#gameStage').hidden = type !== 'game' || screen;
  $('#hall').classList.toggle('whole', whole);
  $('#stageCover').hidden = !whole && !(type === 'game' && S.room.game?.status === 'reveal' && !screen); // (a round is over: there's the song)
  $('#wallBtn').hidden = !whole;
  $('#sleeveBtn').hidden = !plain;
  $('#sleeveBtn').setAttribute('aria-pressed', String(whole));
  $('#sleeveBtn').setAttribute('aria-label', whole ? 'Show the people again' : 'Show the whole cover');
  if (plain) paintCover($('#sleeve'), m, { small: true, lazy: false });
}

/** What's worth knowing about a song, the most important first: on a phone only the first fits. */
function drawTag(m) {
  const tags = [];
  if (m && !m.hidden) {
    if (m.type === 'youtube') tags.push(el('span', 'tag needs-screen', 'Screen on'));
    if (m.live) tags.push(el('span', 'tag live', 'Live radio'));
    if (m.src === 'copy') tags.push(el('span', null, 'Everyone plays their own copy'));
    if (m.auto) tags.push(el('span', null, m.group ? 'Picked for all of you' : 'Picked by autoplay')); else if (m.by && people().length > 1) tags.push(el('span', null, `Added by ${m.byPid === S.myPid ? 'you' : m.by}`));
    // From somebody's list, and perhaps the wrong one: the way out is right here.
    const swap = m.want && (can('play') || m.byPid === S.myPid);
    if (isPhone && m.bg !== false && m.src !== 'copy' && !swap) tags.push(el('span', null, 'Screen can be off'));
    if (swap) tags.splice(1, 0, btn('word', 'Swap', () => emit('swap:open', { song: m }), { aria: `Swap ${m.want.title} for another song` }));
  }
  $('#nowTag').replaceChildren(...tags);
}

let heard = ''; // whose phone is without which song, once somebody has read it
/** One message at a time, the most useful one. Never drawn over a video. */
function notice(m) {
  const n = (text, ...actions) => ({ text, actions: actions.filter(Boolean) });
  if (document.body.classList.contains('offline')) return n(isPlaying() && m?.type !== 'youtube' ? 'No connection. The music keeps going; you’ll catch up when it’s back.' : 'No connection. Reconnecting…');
  if (!m) return null;
  if (needsTap()) return { ...n('The music goes on without you.', btn('btn primary', 'Jump back in', goLive, { icon: 'repeat' })), jump: true };
  if (local.stopped === 'system') return { ...n('Your phone paused the sound.', btn('btn primary', 'Jump back in', goLive, { icon: 'repeat' })), jump: true };
  if (local.stopped && isPlaying()) return n('Paused just for you.', btn('btn primary small', 'Join back in', goLive));
  if (local.remote) return n('This device is a remote. Sound comes from the others.', btn('btn small', 'Play here too', () => emit('listening:sound')));
  if (failed()) {
    return n(trouble.message || 'This song can’t play here.', m.src === 'file' && trouble.why !== 'lost' ? btn('btn small', 'Try again', again)
      : can('play') ? btn('btn small', 'Next song', () => ask('media:next').then(reply)) : btn('btn small', 'Vote to skip', () => ask('media:voteSkip').then(reply)));
  }
  if (m.src === 'file' && !getFile(m.ref)) return n(`Getting this song from ${m.by || 'a friend'}… ${Math.round(fileProgress(m.ref) * 100)}%`);
  // A song from somebody's phone that didn't reach everybody: whose phone is without it?
  const without = m.src === 'file' ? people().filter(u => u.status === 'missing' && u.pid !== S.myPid).map(u => u.name) : [], about = `${m.id}|${without}`;
  if (without.length && heard !== about) return n(`${phonesOf(without)} ${lacks(without)} this song.`, btn('icon', '', () => { heard = about; draw(); }, { icon: 'x', aria: 'Got it' }));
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

// ---------- the two keys that pause ----------
/** A key that has just changed its meaning by itself, because a friend paused or a call came in: a tap that was already on its way
 *  was meant for what it said before, so for half a second it does nothing. */
const meant = new Map();
let pressed = -1e9;
function means(key, what) {
  const was = meant.get(key), now = performance.now();
  if (was?.what !== what) meant.set(key, { what, since: was && now - pressed > 1500 ? now : -1e9 });
}
const justTurned = key => performance.now() - (meant.get(key)?.since ?? -1e9) < 500;
const onTap = (key, run) => { key.onclick = () => { if (justTurned(key)) return; pressed = performance.now(); run(); }; };

function drawKeys(m, game) {
  const all = can('play'), on_ = isPlaying(), out = amOut(), big = $('#playBtn'), me = $('#meBtn');
  const mine = { icon: out || !on_ ? 'play' : 'pause', say: out ? 'Join back in, just me' : 'Pause for just me', off: !m || (!out && !on_) || (local.remote && !out) };
  const everyone = { icon: on_ ? 'pause' : 'play', say: on_ ? 'Pause for everyone' : 'Play for everyone', off: !m || game || (on_ && heldBack()) };
  const use = all ? everyone : mine;
  big.classList.toggle('mine', !all);
  big.dataset.word = all ? 'Everyone' : 'Just me';
  setIcon(big, use.icon); big.setAttribute('aria-label', use.say); big.disabled = use.off;
  means(big, use.say);
  me.hidden = !all || !m || waiting();
  me.classList.toggle('out', out && on_);
  setIcon(me, out ? 'play' : 'pause'); me.setAttribute('aria-label', mine.say); me.disabled = mine.off;
  means(me, mine.say);
}
onTap($('#playBtn'), () => { if (can('play')) pressEveryone().then(reply); else pressMe(); });
onTap($('#meBtn'), pressMe);

/** A room that has just been started gets its first song from the server, a moment later. Until then nobody is asked to pick one. */
let coming = 0;
on('room:opening', () => { coming = performance.now() + 6500; setTimeout(draw, 6600); });
function draw() {
  if (!S.room) return;
  const m = waiting() ? null : nowPlaying(), game = gameRunning(); // (its song may be here already, for the first beat: see waiting())
  drawStage(m);
  if (m) coming = 0; // it's there
  const title = game && m?.hidden ? 'Guess the Song' : m ? m.title : waiting() ? S.room.name : performance.now() < coming ? 'A song is coming' : S.room.history?.length ? 'Pick the next song' : 'Pick the first song';
  if (changed('title', title)) { setText($('#nowTitle'), title); fitTitle($('#nowTitle')); }
  setText($('#barTitle'), title);
  setText($('#barBy'), m && !m.hidden ? m.author || S.room.name : S.room.name);
  const by = $('#nowBy');
  if (changed('by', [m?.id, m?.author, m?.hidden, !!m, waiting(), S.room.hostName])) {
    if (!m && waiting()) by.replaceChildren(S.role === 'owner' ? 'Your party' : `Hosted by ${S.room.hostName || 'a friend'}`);
    else if (!m) by.replaceChildren(btn('btn primary', S.offline ? 'Pick songs from this phone' : 'Find music', () => (S.offline ? emit('files:pick') : go('search'))));
    else if (S.room.media?.page && m.id === S.room.media.id && !m.hidden) {
      // A key, not a link: as long as a link can be seen, Chrome wakes the whole page for every picture the lights move (see ARCHITECTURE.md, "At rest").
      const page = S.room.media.page, open = el('button', 'by-page', m.author || 'Open the original');
      open.type = 'button'; open.setAttribute('role', 'link');
      open.onclick = () => window.open(page, '_blank', 'noopener,noreferrer');
      by.replaceChildren(open);
    } else by.replaceChildren(m.hidden ? 'Listen closely' : m.author || '');
  }
  if (changed('tag', [m?.id, m?.hidden, m?.by, people().length, m?.auto, m?.want, can('play')])) drawTag(m);
  drawNotice(m);
  drawKeys(m, game);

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
on('room:left', () => { fileVideo.remove(); whole = false; coming = 0; meant.clear(); document.body.classList.remove('watching', 'gaming'); });

// ---------- what I'm doing, for the faces on the line and the People list ----------
let sent = '';
export function reportStatus() {
  if (!S.room) return;
  const m = nowPlaying(), missing = (m?.src === 'copy' && !getCopy(m.ref)) || (failed() && m.src === 'file' && !getFile(m.ref));
  const status = local.remote ? 'remote' : amOut() ? 'stopped' : missing ? 'missing' : failed() ? 'failed' : document.hidden ? (listening() || !isPlaying() ? 'pocket' : 'away') : local.muted ? 'muted' : 'listening';
  const position = status === 'stopped' ? Math.round(local.stoppedAt * 10) / 10 : undefined;
  const key = `${S.myId}|${status}|${position}`;
  if (key === sent) return;
  sent = key;
  emit('status:send', { status, position });
}
on('engine:change', reportStatus);
on('render', reportStatus);
document.addEventListener('visibilitychange', () => setTimeout(reportStatus, 400));

// ---------- the other keys ----------
const skip = async () => { const r = await pressNext(); if (!r?.ok) reply(r); else if (!can('play')) toast(r.voted ? 'You voted to skip' : 'Vote taken back'); return !!r?.ok; };
$('#prevBtn').onclick = () => pressPrevious().then(reply);
$('#nextBtn').onclick = skip;
$('#repeatBtn').onclick = () => {
  const next = { off: 'all', all: 'one', one: 'off' }[S.room.settings.repeat];
  ask('room:settings', { repeat: next }).then(r => (r.ok ? toast({ off: 'Repeat is off', all: 'Repeating the whole queue', one: 'Repeating this song' }[next]) : reply(r)));
};
$('#optionsBtn').onclick = () => emit('listening:open');
$('#likeBtn').onclick = () => { const m = nowPlaying(); if (m) toast(toggleLike({ ...m, art: m.art }) ? 'Saved to your liked songs' : 'Removed from liked songs'); };
$('#volumeBox').hidden = !canSetVolume;
$('#volume').oninput = e => setVolume(e.target.value / 100);
$('#muteBtn').onclick = toggleMute;

// ---------- the whole sleeve: swipe it for the next song, two taps for a heart, one tap and the people are back ----------
function open(yes) {
  whole = yes;
  draw(); emit('hall:move');
  if (yes && can('play') && store.get('jam:swipehint') !== '1') { store.set('jam:swipehint', '1'); setTimeout(() => whole && hint('Swipe the cover for the next song'), 700); }
}
$('#sleeveBtn').onclick = () => open(!whole);
const wall = $('#wallBtn');
let grip = null, once = 0;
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
  if (by < -w * 0.22) { if (!await skip()) p?.back(); return; }
  p?.back();
  if (by > w * 0.22 && can('play')) pressPrevious().then(reply);
};
wall.addEventListener('pointerup', letGo);
wall.addEventListener('pointercancel', letGo);
wall.addEventListener('click', () => {
  if (wall.dataset.swiped) { wall.dataset.swiped = ''; return; }
  if (once) { clearTimeout(once); once = 0; return react('❤️'); }
  once = setTimeout(() => { once = 0; open(false); $('#sleeveBtn').focus({ preventScroll: true }); }, 260);
});
let tip;
/** A line over the sleeve that goes by itself. */
function hint(text, ms = 4500) { setText($('#wallTip'), text); $('#wallTip').classList.add('on'); clearTimeout(tip); tip = setTimeout(() => $('#wallTip').classList.remove('on'), ms); }

// The song's name is measured, so it has to be measured again when its place changes.
new ResizeObserver(() => fitTitle($('#nowTitle'))).observe($('.now-text'));
document.fonts?.ready.then(() => fitTitle($('#nowTitle')));

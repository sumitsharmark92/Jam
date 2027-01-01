// The conductor: makes this device play what the room is playing, at the same moment as everyone else.
//
// It never waits for the server to say "next". It knows the timeline (shared/timeline.js), the queue and
// the server's clock, so a locked phone, a slow network or a lost connection doesn't stop the music.
//
// Sends: engine:change (something to redraw), engine:blocked (needs a tap), engine:failed ({ item, message })
import { on, emit } from '../core/bus.js';
import { S, alone, gameRunning, can, waiting } from '../core/state.js';
import { socket, ask } from '../core/socket.js';
import { serverNow, syncClock, synced } from '../core/clock.js';
import { go } from '../core/views.js';
import { store } from '../utils/storage.js';
import { playable, keyOf } from '../utils/media.js';
import { isPhone } from '../utils/links.js';
import { restartStreams } from '../utils/microphone.js';
import { endsAt, positionAt, project, upcoming } from '../../shared/timeline.js';
import { audioDeck, audioElement, keepAwake, keepingAwake, onAudio, unlockAudio } from './audio.js';
import { loud, loudDeck, loudReady, prepareLoud, renewLoud } from './loud.js';
import { onVideo, videoDeck, warmYouTube, youtubeDeck } from './video.js';
import { clearPrefetch, isReady, prepare } from './prefetch.js';
import { fetchFile, getFile } from './files.js';
import { getCopy } from './copies.js';
import { clearLockScreen, onLockScreen, showOnLockScreen } from './lockscreen.js';
import { every, wakeIn } from './ticker.js';
import { closeYouTubeWindow } from './background.js';
import { awayOn, backAgain, comingAway, giveUpAway, takeAway, warmAway } from './away.js';

/** Choices for this device only. */
export const local = {
  stopped: null,                                   // null, 'me' (I paused it) or 'system' (a call, unplugged headphones)
  stoppedAt: 0,
  remote: store.get('jam:remote') === '1',         // controls only, no sound from this device
  delay: Number(store.get('jam:delay')) || 0,      // ms to play ahead, for slow Bluetooth speakers
  volume: Math.min(1, Math.max(0, Number(store.get('jam:volume') ?? 1))),
  muted: false,
  sleepAt: 0, sleepAfterSong: false,
};
let deck = null;                 // audioDeck, videoDeck or youtubeDeck
let loadedKey = '', loadedAt = 0; // which item is loaded, and for which start
let blocked = false, failedId = null;
let lastSeek = 0, jumped = 0, seekLag = 0.05, startLag = 0.04, started = 0, switchLag = 0.08, switched = 0, drift = 0, hushSince = 0, hiddenSince = 0;
let frozenAt = -1, frozenSince = 0, seen = 0;

const reportOnce = new Map();
const once = (what, id) => { if (reportOnce.get(what) === id) return false; reportOnce.set(what, id); return true; };

// ---------- what should be playing right now ----------
let hereSince = Infinity;
/** A planned party starts by itself. If the server's news is late, or never comes, a phone that has been waiting starts it alone. */
const opening = (r, now) => (r && !r.media && waiting() && r.queue?.length && now >= r.plan.at - 1000 && hereSince < r.plan.at - 1000
  ? { ...r, media: r.queue[0], queue: r.queue.slice(1), playing: true, position: 0, at: r.plan.at } : r);
export function plan(now = serverNow()) {
  const r = opening(S.room, now);
  if (!r?.media) return null;
  if (gameRunning()) return { item: playable(r.media), play: r, next: [], predicted: false };
  const p = project(r, r, now, r.settings.repeat);
  return { item: p.play.media, play: p.play, next: upcoming({ media: p.play.media, queue: p.queue, auto: p.auto, settings: r.settings }).slice(0, 2), predicted: p.play.media !== r.media };
}
/** The song on right now. Runs ahead of the server's news when this phone knows better. */
export const nowPlaying = () => plan()?.item || null;
export const position = () => { const p = plan(); return p?.item ? Math.max(0, positionAt(p.play, serverNow())) : 0; };
export const isPlaying = () => !!plan()?.play.playing;
export const listening = () => !!deck && !loadedKey.startsWith('away:') && deck.playing() && !local.stopped && !local.remote;
export const needsTap = () => blocked;
/** The room plays on, and this phone isn't with it: paused just for me, held back by the browser, or stopped by the phone. */
export const amOut = () => blocked || !!local.stopped;
/** …and it wasn't my own doing. */
export const heldBack = () => blocked || local.stopped === 'system';
export const failed = () => failedId !== null && failedId === nowPlaying()?.id;
export const syncInfo = () => ({ drift: Math.round(drift * 1000), kind: deck?.kind || null, waiting: !!deck?.waiting?.(), hush: keepingAwake(), away: playingAway() ? deck.item.title : '', ready: S.room ? upcoming(S.room).slice(0, 1).map(isReady)[0] || false : false });

/** Starting a song takes a blink. One that's already on this phone begins that much early, so its first note is on time. */
function headStart(now) {
  const p = plan(now), next = p?.next[0];
  if (deck === loudDeck) return next && next.id !== p.item?.id && loudReady(next) ? 400 : 0; // placed early on the sound card's clock
  return next && next.id !== p.item?.id && next.type === 'audio' && isReady(next) ? switchLag * 1000 : 0;
}

/**
 * Is the music from here on already on this device? Then a late start is the device's own, and worth remembering for next time.
 * A slow download isn't: learning from it would start the next song too early.
 */
const onHand = (d, at = d.time()) => (d.has ? isReady(d.item) || d.has(at) : d.loaded());

function deckFor(item) {
  if (item.type === 'youtube') return youtubeDeck;
  // A video link has a picture while you're looking, and carries on as sound when the screen is off.
  if (item.type === 'video') return document.hidden ? audioDeck : videoDeck;
  if (loud.on && !document.hidden && loudReady(item)) return loudDeck;
  return audioDeck;
}
let ducked = 1, duckGoal = 1, duckAt = 0, duckTimer = null;
/** Turns the music down while someone talks (0 to 1), smoothly. Phones that don't let pages set the volume ignore it. */
export function duckTo(v) {
  if (v === duckGoal) return;
  duckGoal = v; duckAt = performance.now();
  clearInterval(duckTimer);
  duckTimer = setInterval(glide, 50);
}
/** Steps by the time that has passed, not by how often it's called: a locked phone slows page timers to once a second. */
function glide() {
  if (ducked === duckGoal) return;
  const now = performance.now(), part = 1 - Math.exp((duckAt - now) / (duckGoal < ducked ? 85 : 290));
  duckAt = now;
  ducked = Math.abs(duckGoal - ducked) < 0.06 ? duckGoal : ducked + (duckGoal - ducked) * part;
  deck?.volume(local.volume * ducked);
  if (ducked === duckGoal) clearInterval(duckTimer);
}
every(100, glide);
function applyVolume(d = deck) { d?.volume(local.volume * ducked); d?.mute(local.muted || (loud.quiet && d !== loudDeck)); }
function unload() {
  if (deck) deck.stop();
  deck = null; loadedKey = '';
}

// ---------- before there's a room ----------
let tapped = null; // { song, asked }: a tapped song that plays already, while its room is on the way
/** Plays a song here and now. False when it isn't one that can (a video, a friend's file). */
export function playEarly(song) {
  if (S.roomCode || song?.type !== 'audio' || !song.url || local.remote) return false;
  tapped = { song, asked: 0 };
  deck = audioDeck; loadedKey = 'early';
  audioDeck.load(song, 0, true);
  applyVolume(audioDeck);
  return true;
}
export function stopEarly() { if (!tapped) return; tapped = null; if (loadedKey === 'early') unload(); emit('early:over'); }
export const earlySong = () => tapped?.song || null;
/** The room is there. If it plays the same song, the room goes where the song is, not the other way round, and nothing is
 *  heard of it. True: leave the sound alone for now. */
function takeOver(p, now) {
  const { item, play } = p || {}, t = performance.now();
  tapped.since ||= t;
  if (!item) { if (t - tapped.since < 6000) return true; stopEarly(); return false; } // the song is on its way into the room
  if (keyOf(item) !== keyOf(tapped.song) || !S.isCtl) { stopEarly(); return false; }
  if (!item.live) {
    if (!tapped.asked) { tapped.asked = t; ask('player:seek', { position: audioDeck.time() + 0.1 }); }
    if (Math.abs(positionAt(play, now) - audioDeck.time()) > 1.5 && t - tapped.asked < 3000) return true;
  }
  audioDeck.adopt(item); loadedKey = `${item.id}:audio`; loadedAt = play.at; switched = 0; lastSeek = t;
  tapped = null;
  emit('engine:change');
  return false;
}

// ---------- the loop ----------
const MAX_HUSH_MS = 20 * 60 * 1000;
let hold = 0; // someone clicked the video: leave it as it is until we know what it was
export function tick() {
  if (performance.now() < hold && !document.hidden) return;
  const now = serverNow(), early = headStart(now), p = plan(now + early);
  if (S.roomCode && !p?.item && waiting()) return beforeParty(now);
  if (tapped && (!S.roomCode || takeOver(p, now))) return;
  if (!S.roomCode || !p?.item) { if (deck) unload(); keepAwake(false); if (S.roomCode) clearLockScreen(); return; }
  const { item, play } = p;
  sleepCheck(p);

  // Songs that are coming: load them early. Wait until the current one is flowing, so it isn't slowed down.
  const flowing = deck !== audioDeck || !audioDeck.item || audioDeck.item.live || audioDeck.bufferedTo() >= (audioDeck.duration() || Infinity) - 1 || positionAt(play, now) > 12;
  const watching = item.type === 'youtube' && isPhone && !local.remote && !S.offline && awayOn();
  if (watching) warmAway();
  if (flowing && !local.remote) prepare(playingAway() ? deck.item : item, [...p.next.filter(n => n.bg !== false), watching && comingAway(S.room.queue)].filter(Boolean));
  if (endsAt(play) !== Infinity && !gameRunning()) wakeIn('end', endsAt(play) - early - now + 2, tick);

  if (local.remote) { if (deck) unload(); keepAwake(false); clearLockScreen(); return; }
  if (local.stopped) { if (deck?.playing()) deck.pause(); keepAwake(false); lockScreen(p); return; }

  // Nothing this phone may play right now (YouTube with the screen off, or the host paused).
  // Stay awake quietly for a while, so the next song or the host's "play" still reaches a locked phone.
  if (document.hidden && isPhone && (item.type === 'youtube' || !play.playing)) {
    if (watching && play.playing && !blocked && playAway(item)) return;
    const quietFor = Date.now() - (hushSince || (hushSince = Date.now()));
    if (deck && deck !== audioDeck && deck.playing()) deck.pause();
    if (quietFor < MAX_HUSH_MS && !blocked) { if (deck === audioDeck) { deck = null; loadedKey = ''; } keepAwake(true); } else keepAwake(false);
    lockScreen(p);
    return;
  }
  hushSince = 0;
  if (loud.on && !document.hidden) prepareLoud([item, ...(endsAt(play) - now < 45000 ? p.next.slice(0, 1) : [])], tick);
  const want = deckFor(item);
  keepAwake(want === loudDeck && isPhone); // keeps the ordinary player ready for when the screen goes off
  const key = `${item.id}:${want.kind}`;
  if (key !== loadedKey || (item.type === 'audio' && !want.item)) return change(p, want, key, now);
  follow(p, now);
  lockScreen(p);
}

/** Other music on this phone while the room watches a video it may not play now (see away.js). False: there's none, so stay quiet. */
const playingAway = () => loadedKey.startsWith('away:') && deck === audioDeck && !!audioDeck.item;
let stumbles = 0;
function playAway(video) {
  const t = performance.now();
  if (playingAway()) {
    const d = audioDeck.duration(), over = !audioDeck.item.live && d > 0 && audioDeck.time() > d - 0.35 || !audioDeck.playing() && t - lastSeek > 5000;
    if (!over) { lockScreenAway(audioDeck.item, video); return true; }
  }
  const song = takeAway(S.room.queue);
  if (!song) return false;
  if (deck && deck !== audioDeck) deck.pause(); // also when it has stopped by itself: it shouldn't try to start again
  deck = audioDeck; loadedKey = `away:${song.id}`; loadedAt = 0; lastSeek = t; drift = 0; hushSince = 0;
  audioDeck.load(song, 0, true);
  applyVolume(audioDeck);
  lockScreenAway(song, video);
  emit('engine:change');
  return true;
}
function lockScreenAway(song, video) {
  showOnLockScreen({ title: song.title, artist: `${song.author ? `${song.author}. ` : ''}Until you’re back: the room is watching ${video.title}`, art: song.artBig || song.art || '', live: song.live, playing: true, position: audioDeck.time(), duration: song.live ? 0 : audioDeck.duration() });
  lockShown = true;
}

/** Counting down to a party. The opening song loads early, and in the last hour a locked phone stays awake for it. */
function beforeParty(now) {
  const { at } = S.room.plan, left = at - now;
  if (deck) unload();
  if (!local.remote) prepare(null, S.room.queue.slice(0, 1));
  wakeIn('party', Math.min(left - 990, 3600000), tick);
  const awake = document.hidden && isPhone && left < 3600000 && !local.remote && !blocked;
  keepAwake(awake);
  if (awake) showOnLockScreen({ title: S.room.name, artist: `Starts at ${new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`, art: '', live: true, playing: true }); else clearLockScreen();
}

/** A different song (or the same one on another deck). */
function change(p, want, key, now) {
  const { item, play } = p;
  if (failedId === item.id) return;
  if (want === loudDeck) {
    if (deck && deck !== want) deck.stop();
    deck = want; loadedKey = key; loadedAt = play.at; frozenAt = -1;
    want.steer(item, play);
    applyVolume(want);
    lockScreen(p);
    emit('engine:change');
    if (nowPlaying()?.id !== item.id) wakeIn('shown', play.at - now + 2, () => emit('engine:change'));
    return;
  }
  if (item.src === 'file' && !getFile(item.ref)) {
    // A friend's file that's still on its way.
    if (deck?.playing()) deck.pause();
    fetchFile(item).then(() => tick()).catch(e => { if (nowPlaying()?.id === item.id) fail(item, e.message, e.lost ? 'lost' : ''); });
    lockScreen(p);
    return;
  }
  if (item.src === 'copy' && !getCopy(item.ref)) { if (deck) unload(); lockScreen(p); return; } // a film: the stage asks for their own copy
  if (deck && deck !== want) deck.stop();
  deck = want;
  loadedKey = key;
  loadedAt = play.at;
  drift = 0; frozenAt = -1;
  const wait = play.playing ? play.at - now : 0;     // starts a moment from now, together
  const soon = wait <= Math.max(60, want === audioDeck && isReady(item) ? switchLag * 1000 + 5 : 0);
  const at = Math.max(0, positionAt(play, now) + (play.playing ? local.delay / 1000 : 0));
  applyVolume(want);
  if (!soon && !document.hidden && want.kind !== 'youtube') {
    want.load(item, at, false);
    wakeIn('start', wait - startLag * 1000, () => { if (loadedKey === key && !local.stopped) { started = onHand(want) ? performance.now() : 0; want.play(); } });
  } else if (!soon && document.hidden && want === audioDeck) {
    // Locked phone: silence would let the system stop us, so run the song muted until its start.
    want.load(item, at, true);
    want.mute(true);
    wakeIn('start', wait, () => { if (loadedKey === key) { want.seek(Math.max(0, positionAt(play, serverNow()))); applyVolume(want); } });
  } else {
    // Loading takes a blink: start where the room will be by then. With a head start, that's the very first note.
    const blink = want.kind === 'youtube' ? 0.2 : Math.max(0, switchLag - Math.max(0, wait) / 1000);
    want.load(item, play.playing && !item.live ? at + blink : at, play.playing);
    switched = isReady(item) ? performance.now() : 0;
  }
  lastSeek = performance.now();
  lockScreen(p);
  emit('engine:change');
  if (nowPlaying()?.id !== item.id) wakeIn('shown', wait + 2, () => emit('engine:change')); // it began a touch early; the page follows on time
}

/** Same song: play, pause, and stay together. */
function follow(p, now) {
  const { item, play } = p;
  const d = deck, t = performance.now();
  if (d === loudDeck) { d.steer(item, play); drift = d.error(); loadedAt = play.at; return; }
  if (!play.playing) {
    if (d.playing()) d.pause();
    if (!item.live && Math.abs(d.time() - play.position) > 0.4) d.seek(play.position);
    d.rate(1); drift = 0; loadedAt = play.at;
    return;
  }
  const expected = positionAt(play, now) + local.delay / 1000;
  if (now < play.at - 30) { // a start or resume that's a moment away
    if (loadedAt !== play.at) {
      loadedAt = play.at;
      if (d.playing() && !document.hidden) d.pause();
      if (!item.live && Math.abs(d.time() - play.position) > 0.08) d.seek(play.position);
      wakeIn('start', play.at - now - startLag * 1000, () => { if (deck === d && !local.stopped) { started = onHand(d) ? performance.now() : 0; d.play(); } });
    }
    return;
  }
  if (loadedAt !== play.at) { loadedAt = play.at; if (d.kind === 'youtube' || !d.playing()) d.play(); }
  if (!d.playing()) {
    if (blocked) return;
    if (item.duration && expected >= item.duration - 0.4) return; // over; the timeline moves on by itself
    if (t - lastSeek < 700) return;
    if (!item.live) d.seek(expected);
    d.play();
    lastSeek = t;
    return;
  }
  if (item.live) return watchForFreeze(d, item, 0, t);
  if (d.waiting()) return watchForFreeze(d, item, expected, t);
  watchForFreeze(d, item, expected, t);
  if (d === audioDeck) report(item, d.duration()); // again here: a song can load before the server's news of it arrives

  const diff = d.time() - expected; // + means we're ahead of the room
  drift = diff;
  const off = Math.abs(diff);
  // Learn how slowly this device starts, changes song and jumps, once the sound is moving. Bluetooth can take over half a second.
  const flowing = d.time() - seen > 0.02 && d.time() - seen < 1; seen = d.time();
  const learn = (lag, share, most) => (off > 1.5 ? lag : Math.max(0, Math.min(most, lag - diff * share)));
  if (started && t - started > 300 && (flowing || t - started > 2000)) { if (flowing) startLag = learn(startLag, 0.5, d.fine ? 0.8 : 0.25); started = 0; }
  if (switched && t - switched > 300 && (flowing || t - switched > 2000)) { if (flowing && d.fine) switchLag = learn(switchLag, off > 0.2 ? 0.9 : 0.6, 1.2); switched = 0; }
  const jumpAt = d.fine ? (document.hidden ? 1 : 0.4) : 0.9;
  if (off > jumpAt) {
    if (t - lastSeek < 2500) return;
    // Jumping takes a moment, so aim a little ahead. If the last jump landed too late, aim that much further.
    if (jumped && t - jumped < 5000) seekLag = learn(seekLag, 1, 1.5);
    const to = expected + (d.fine ? seekLag : 0.25);
    jumped = d.fine && onHand(d, to) ? t : 0;
    d.rate(1);
    d.seek(to);
    lastSeek = t;
    return;
  }
  if (jumped && flowing && t - jumped > 400 && t - jumped < 1400) seekLag = learn(seekLag, 0.3, 1.5);
  if (d.fine) {
    // Close small gaps by playing a touch faster or slower. Nobody can hear it.
    if (off > 0.022) d.rate(1 - Math.max(-0.06, Math.min(0.06, diff * (off > 0.12 ? 0.5 : 0.35))));
    else if (off < 0.01) d.rate(1);
  } else if (off > 0.12 && !d.nudging() && t - lastSeek > 1500) d.nudge(diff);
}
/** A stream that says it's playing but isn't moving: give it a fresh connection. */
function watchForFreeze(d, item, expected, t) {
  if (d !== audioDeck) return;
  const at = d.time();
  if (Math.abs(at - frozenAt) > 0.01) { frozenAt = at; frozenSince = t; return; }
  if (t - frozenSince > (navigator.onLine ? 7000 : 15000)) { frozenSince = t; d.reload(item.live ? 0 : expected); }
}

let problem = '';
function fail(item, message, why = '') {
  if (!item || failedId === item.id) return;
  failedId = item.id;
  problem = why || message;
  emit('engine:failed', { item, message, why });
  emit('engine:change');
  if (!gameRunning() && item.src !== 'copy') setTimeout(() => { if (S.room?.media?.id === item.id) ask('media:failed', { id: item.id, why }); }, 2500);
}

function lockScreen(p) {
  const { item, play } = p;
  if (deck === youtubeDeck && !document.hidden) return clearIfShown(); // YouTube shows its own
  const playing = play.playing && !local.stopped;
  const video = item.type === 'youtube';
  showOnLockScreen({
    title: item.hidden ? 'Guess the Song' : video ? `Video in the room: ${item.title}` : item.title,
    artist: video ? 'Open OneMeet to watch. Music goes on with the next song.' : !play.playing ? 'Paused by the host' : local.stopped ? 'Paused for you. Play to join back in.' : item.author || S.room.name,
    art: item.hidden ? '' : item.artBig || item.art || '', live: item.live, playing,
    position: local.stopped ? local.stoppedAt : Math.max(0, positionAt(play, serverNow())), duration: video ? 0 : item.duration || 0,
  });
  lockShown = true;
}
let lockShown = false;
function clearIfShown() { if (lockShown) { clearLockScreen(); lockShown = false; } }

// ---------- just for me ----------
let stoppedWhen = 0;
export function stopForMe(why = 'me') {
  if (local.stopped) return;
  local.stopped = why; stoppedWhen = Date.now();
  local.stoppedAt = position();
  deck?.pause();
  tick();
  emit('engine:change');
}
/**
 * The same place in the song, through a new way out of this device. A phone decides where a sound goes when it starts
 * (utils/microphone.js explains), so when something changed, or it's silent for no reason, the sound has to start again.
 */
export function freshSound() {
  const p = plan(), now = serverNow();
  if (loud.on) renewLoud();
  if (!deck?.reload || !deck.item || p?.item?.id !== deck.item.id) return;
  const on_ = p.play.playing && !local.stopped, soon = p.play.at > now + 30; // about to start: the timer that's running will do it
  deck.reload(p.item.live ? 0 : local.stopped ? local.stoppedAt : on_ && !soon ? position() + local.delay / 1000 + switchLag : Math.max(0, p.play.position), on_ && !soon);
  applyVolume();
  drift = 0; frozenAt = -1; lastSeek = performance.now(); switched = isReady(deck.item) ? lastSeek : 0;
}
/** “No sound here?” */
export function soundAgain() { if (local.remote) setRemote(false); else if (local.stopped || blocked) goLive({ fresh: true }); else freshSound(); }
/**
 * The microphone went on or off. If the phone stopped the music for it, carry on.
 * If it changed where sounds go, all of them start again: voices and shared screens, then the music.
 */
export async function afterMicrophone({ changed }) {
  if (changed) await restartStreams();
  if (local.stopped === 'system' && Date.now() - stoppedWhen < 4000) goLive();
  else if (changed) freshSound();
}
/** Try the same thing afresh, for example with another file. */
export function again() { failedId = null; unload(); goLive(); }
/** Join back in, live. Call it from a tap when you can. `fresh` also opens the sound anew. */
export function goLive({ fresh = false } = {}) {
  closeYouTubeWindow();
  blocked = false; failedId = null;
  local.stopped = null;
  const d = deck, p = plan();
  if (d?.item && p?.item && d.item.id === p.item.id && p.play.playing) { if (d.reload && (p.item.live || fresh)) d.reload(p.item.live ? 0 : position() + switchLag); else d.seek(position() + 0.05); d.play(); lastSeek = performance.now(); }
  tick();
  emit('engine:change');
}
export function setVolume(v) {
  local.volume = Math.min(1, Math.max(0, v));
  local.muted = local.volume === 0;
  store.set('jam:volume', String(local.volume));
  applyVolume(); emit('engine:change');
}
export function toggleMute() { local.muted = !local.muted; if (!local.muted && local.volume === 0) local.volume = 0.6; applyVolume(); emit('engine:change'); return local.muted; }
/** `keep` false: only for this visit, as when someone scans the code on a TV. */
export function setRemote(on_, { keep = true } = {}) { local.remote = on_; if (keep) store.set('jam:remote', on_ ? '1' : '0'); if (!on_) unlockAudio(); local.stopped = null; blocked = false; tick(); emit('engine:change'); }
export function setDelay(ms) { local.delay = Math.max(-500, Math.min(500, Math.round(ms))); store.set('jam:delay', String(local.delay)); lastSeek = 0; emit('engine:change'); }
/** Sleep timer: minutes from now, 'song' for the end of this song, or 0 to switch it off. */
export function setSleep(v) {
  local.sleepAfterSong = v === 'song' ? nowPlaying()?.id ?? false : false;
  local.sleepAt = v && v !== 'song' ? Date.now() + v * 60000 : 0;
  emit('engine:change');
}
function sleepCheck(p) {
  if ((local.sleepAt && Date.now() >= local.sleepAt) || (local.sleepAfterSong !== false && local.sleepAfterSong !== p.item.id)) {
    local.sleepAt = 0; local.sleepAfterSong = false;
    stopForMe('me');
    emit('engine:slept');
  }
}
/** Phones don't let pages set the volume; hide the slider there. */
export const canSetVolume = (() => { const v = audioElement.volume; audioElement.volume = 0.5; const ok = audioElement.volume === 0.5; audioElement.volume = v; return ok; })();

// ---------- controls: buttons, keys, lock screen and clicks on the video all end up here ----------
/** "Everyone": moves the clock of the whole room. For whoever may play music here. Call it from a tap. */
export function pressEveryone() {
  const playing = isPlaying();
  if (!can('play') || gameRunning() || (playing && heldBack())) return Promise.resolve(null);
  if (!socket.connected) return Promise.resolve({ ok: false, error: 'No connection, so this can’t reach everyone. “Just me” works.' });
  if (!playing) {
    // Pausing and playing is what people do when they hear nothing. So it also opens the sound anew (a phone's earbuds can go quiet without a word).
    if (amOut()) goLive({ fresh: true }); else if (deck === audioDeck && (isPhone || isReady(deck.item))) freshSound();
  }
  return ask(playing ? 'player:pause' : 'player:play');
}
/** "Just me": stops this phone, or brings it back to where everybody is. The room's clock never hears of it. */
export function pressMe() { if (amOut()) goLive({ fresh: true }); else if (isPlaying()) stopForMe('me'); }
export const pressNext = () => (can('play') ? ask('media:next') : can('skip') ? ask('media:voteSkip') : Promise.resolve({ ok: false, error: 'Only the host can skip songs in this room.' }));
export const pressPrevious = () => ask('media:prev');
export function jump(by) { const p = plan(); if (can('play') && p?.item && !p.item.live) ask('player:seek', { position: Math.max(0, position() + by) }); }
export const seekTo = to => ask('player:seek', { position: to });

// What doesn't say who it's for: the lock screen, earbuds, the space bar, a click on the video. Earbuds are taken out, phones stop by
// themselves for a call, and a video is touched by accident: while friends are here, none of that may stop the music for them. Alone, it
// stops the room, and the song waits where it is. Playing again is for everyone when a host does it in a room that was paused.
// The other buttons need a real press.
const press = {
  play: () => { if (amOut()) goLive(); else if (!isPlaying() && (S.isCtl || (alone() && can('play')))) ask('player:play'); else goLive(); },
  pause: () => { if (!playingAway() && alone() && can('play') && socket.connected && !gameRunning()) ask('player:pause'); else stopForMe(); },
  next: () => { if (playingAway()) { loadedKey = ''; tick(); } else pressNext(); }, // (away, it's only this phone's song: the others are watching)
  previous: () => { pressPrevious(); },
  seek: seekTo,
  jump,
};
onLockScreen(press);
/** The space bar: like the button on a pair of earbuds. */
export const pressSpace = () => { if (isPlaying() && !amOut()) press.pause(); else press.play(); };

// ---------- news from the decks ----------
const report = (item, duration) => { if (duration > 0 && item?.id != null && item.id === S.room?.media?.id && !item.live && !gameRunning() && Math.abs((item.duration || 0) - duration) > 0.06 && once('length', item.id)) ask('media:info', { id: item.id, duration }); };
onAudio('duration', report);
onVideo('duration', report);
onAudio('progress', () => { const p = plan(); if (p && loadedKey && !loadedKey.startsWith(`${p.item?.id}:`)) tick(); });
const onBlocked = () => { if (blocked) return; blocked = true; emit('engine:blocked'); emit('engine:change'); };
onAudio('blocked', () => { if (tapped) return stopEarly(); if (!playingAway()) return onBlocked(); giveUpAway(); unload(); });
onVideo('blocked', () => { if (!document.hidden) onBlocked(); }); // (hidden, a video can't start anyway: no tap is missing)
onAudio('error', item => (tapped ? stopEarly() : playingAway() ? (++stumbles > 3 && giveUpAway(), unload(), tick()) : fail(item, item.src === 'link' ? 'That link isn’t an audio file this browser can play.' : 'This song didn’t load.')));
onVideo('error', fail);
// Paused by the phone (a call, headphones unplugged): wait for the person, don't blast the speaker.
onAudio('pause', () => { if (!local.stopped && S.room?.playing) stopForMe('system'); });
onAudio('play', () => { if (local.stopped) goLive(); });
// A click on the video is like one on earbuds (above): only for this phone while friends are here. A phone that leaves the page stops its
// video too, sometimes a moment before the page hears that it's hidden: that's nobody's wish.
onVideo('pause', () => {
  hold = performance.now() + 500;
  setTimeout(() => { hold = 0; if (!document.hidden && S.room?.playing) press.pause(); tick(); }, 300);
});
onVideo('starting', () => { hold = performance.now() + 1500; });
onVideo('play', () => {
  hold = 0;
  if (local.stopped) return goLive();
  if (!S.room || S.room.playing || !(S.isCtl || (alone() && can('play')))) return; // (the room is paused: the next look stops the video again)
  hold = performance.now() + 500;
  ask('player:play').then(() => { hold = 0; tick(); });
});
onVideo('change', () => emit('engine:change'));

// ---------- when to look again ----------
on('state', () => tick());
on('file:ready', () => tick());
every(250, tick);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { backAgain(); stumbles = 0; }
  if (document.hidden) hiddenSince = Date.now();
  else if (S.roomCode && Date.now() - hiddenSince > 60000) syncClock(3).then(tick);
  tick();
  wakeLock();
});
window.addEventListener('online', () => tick());

/** Loud mode went on or off, or the phones are being lined up. */
export function refreshLoud() { applyVolume(loudDeck); applyVolume(); tick(); wakeLock(); emit('engine:change'); }

// Keep the screen on only while a video is showing, or in loud mode.
let lock = null;
async function wakeLock() {
  const need = !document.hidden && (loud.on || (deck && deck !== audioDeck && isPlaying() && !local.stopped));
  if (need && !lock && navigator.wakeLock) { try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } catch { /* low battery */ } } else if (!need && lock) { lock.release().catch(() => {}); lock = null; }
}
on('engine:change', wakeLock);

// ---------- joining and leaving ----------
on('room:joining', () => { unlockAudio(); });
on('room:entered', () => { hereSince = serverNow(); local.stopped = null; blocked = false; failedId = null; if (S.room?.media?.type === 'youtube') warmYouTube(); if (!synced()) syncClock().then(tick); });
on('room:left', () => { hereSince = Infinity; local.remote = store.get('jam:remote') === '1'; unload(); keepAwake(false); clearPrefetch(); clearLockScreen(); local.stopped = null; local.sleepAt = 0; local.sleepAfterSong = false; blocked = false; failedId = null; });

/** Where this device is, for coming back after a lost connection. */
export function whereAmI() {
  const p = plan();
  if (!p?.item || p.item.hidden) return null;
  return { id: p.item.id, position: positionAt(p.play, serverNow()), playing: p.play.playing };
}
// For the browser tests and the diagnostics panel.
window.__jam = { S, go, socket, plan, position, local, syncInfo, press, audio: audioElement, deck: () => deck?.kind || null, loud, loudTime: () => loudDeck.time(), problem: () => problem, connected: () => socket.connected && S.myId === socket.id };

// The lock screen and headset buttons (Media Session): title, cover, progress and working controls.
//   Play and pause are only for this phone, as long as friends are in the room (engine/index.js says why).
//   Next, back and the line are for everyone, for whoever may play music here (among friends that's everyone).
//   Everybody else: next is a vote to skip.
import { S, can } from '../core/state.js';
import { isIOS } from '../utils/links.js';
import { bestPicture } from '../utils/pictures.js';

const ms = 'mediaSession' in navigator ? navigator.mediaSession : null;
let shown = '';
let actions = {};
export function onLockScreen(map) { actions = map; }

const set = (name, fn) => { try { ms.setActionHandler(name, fn); } catch { /* this browser doesn't have that button */ } };
let mode = '';
function buttons(live) {
  const all = can('play'), next = all || can('skip');
  const now = `${all}:${next}:${!!live}`;
  if (now === mode) return;
  mode = now;
  set('play', () => actions.play?.());
  set('pause', () => actions.pause?.());
  set('stop', () => actions.pause?.());
  set('nexttrack', next ? () => actions.next?.() : null);
  set('previoustrack', all ? () => actions.previous?.() : null);
  set('seekto', all && !live ? e => actions.seek?.(e.seekTime) : null);
  // On iPhones these two would take the place of next and previous.
  if (!isIOS) {
    set('seekbackward', all && !live ? e => actions.jump?.(-(e.seekOffset || 10)) : null);
    set('seekforward', all && !live ? e => actions.jump?.(e.seekOffset || 10) : null);
  }
}

/** Shows a song (or a note, such as "paused by the host") on the lock screen. */
export function showOnLockScreen({ title, artist, art, live, playing, position = 0, duration = 0 }) {
  if (!ms) return;
  buttons(live);
  const album = S.room ? `${S.room.name} on OneMeet` : 'OneMeet';
  const picture = bestPicture(art), key = [title, artist, picture, album].join('|');
  if (key !== shown) {
    shown = key;
    const artwork = picture ? [{ src: picture, sizes: '480x480' }] : [];
    artwork.push({ src: `${location.origin}/icons/icon-512.png`, sizes: '512x512', type: 'image/png' });
    try { ms.metadata = new MediaMetadata({ title, artist, album, artwork }); } catch { /* bad artwork address */ }
  }
  ms.playbackState = playing ? 'playing' : 'paused';
  try {
    if (duration > 0 && !live) ms.setPositionState({ duration, position: Math.max(0, Math.min(position, duration)), playbackRate: 1 });
    else ms.setPositionState();
  } catch { /* not supported */ }
}
export function clearLockScreen() {
  if (!ms) return;
  shown = ''; mode = '';
  ms.metadata = null;
  ms.playbackState = 'none';
  for (const a of ['play', 'pause', 'stop', 'nexttrack', 'previoustrack', 'seekto', 'seekbackward', 'seekforward']) set(a, null);
}

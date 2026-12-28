// "Leave for the Spotify app": opens Spotify's own app or page, and pauses the room for this person, so that two songs don't play at once.
import { S } from '../../core/state.js';
import { isPlaying, local, stopForMe } from '../../engine/index.js';
import { openSpotify } from '../../utils/spotify.js';

export function inSpotify(url) {
  if (S.roomCode && isPlaying() && !local.stopped) stopForMe('me');
  openSpotify(url);
}

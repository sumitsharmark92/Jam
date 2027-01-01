// "Open in Spotify": Spotify's own app or page, for the person who tapped it and nobody else. Nothing of it is ever heard in the room.
// The room pauses for them meanwhile, so that two songs don't play at once.
import { S } from '../../core/state.js';
import { isPlaying, local, stopForMe } from '../../engine/index.js';
import { openSpotify } from '../../utils/spotify.js';

export const stepOut = () => { if (S.roomCode && isPlaying() && !local.stopped) stopForMe('me'); };
export function inSpotify(url) { stepOut(); openSpotify(url); }

// The beat of the song that's on, for everything that moves with it: the people in the room, the television, the dance floor, and
// what somebody throws. Worked out from where the song is, so it's the same moment on every phone.
import { amOut, isPlaying, nowPlaying, position } from './index.js';

/** { bpm, at, going }: how fast it is, where it is (in seconds), and whether it moves at all. Very fast ones are felt at half their
 *  speed, and one that doesn't say how fast it is has the beat of the first screen: 92. */
export function beat() {
  const m = nowPlaying(), bpm = m?.bpm >= 60 && m.bpm <= 200 ? (m.bpm > 150 ? m.bpm / 2 : m.bpm) : 92;
  return { bpm, at: position(), going: !!m && isPlaying() && !amOut() };
}
/** How long until the next beat, in ms: what somebody throws lands on it. 0 while nothing moves, or when one has only just been. */
export function toBeat() {
  const { bpm, at, going } = beat(), one = 60000 / bpm, since = (at * 1000) % one;
  return going && since > 50 ? one - since : 0;
}

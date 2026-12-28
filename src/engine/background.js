// A room's YouTube video in a window of its own, in the Android app (android/…/WatchActivity.kt). Whoever goes to another app
// takes it along as a small window in the corner. It's YouTube's own player and stays on the screen; the page only opens and
// closes it. It plays that one video for this phone alone, and doesn't follow the room: "Join back in" does.
import { appVersion } from '../utils/android.js';
import { session } from '../utils/storage.js';

const SINCE = 70600; // 7.6.0, the first app with this window. In an older one the music would only stop.
const OPEN = 'jam:window'; // kept for this tab: Chrome may load the page anew while you're in another app
const link = query => `intent://watch?${new URLSearchParams(query)}#Intent;scheme=humtaal;package=me.sumitlabs.humtaal;end`;

/** Are we inside an Android app that has this window? */
export const inOneMeetApp = () => appVersion() >= SINCE;

/** Opens the window, `at` seconds into the video. Soon after a tap: Chrome opens another app only when a person asked for it. */
export function keepYouTubeOnScreen(videoId, at = 0) {
  session.set(OPEN, '1');
  location.href = link({ v: videoId, t: Math.max(0, at).toFixed(1), now: Date.now() });
}
/** The room's own sound is back, so the window goes. Without a tap, or out of sight, the page can't reach the app: then it's done the next time. */
export function closeYouTubeWindow() {
  if (!session.get(OPEN) || document.hidden || navigator.userActivation?.isActive === false) return;
  session.del(OPEN);
  location.href = link({ close: 1 });
}

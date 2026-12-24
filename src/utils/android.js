// The Android app (see android/). It opens this same site full screen, and it can do what no browser on a phone can:
// share the phone's whole screen.
import { isAndroid } from './links.js';
import { session } from './storage.js';

const APP = 'me.sumitlabs.humtaal';
// The first page in the app says where it was opened. Kept for this tab only: Chrome and the app share everything else.
if (document.referrer.startsWith(`android-app://${APP}`)) session.set('jam:app', '1');
/** Are we inside the app right now? */
export const inApp = () => session.get('jam:app') === '1';
/** Is the app on this phone? Chrome can tell, for an app that says it belongs to this site. */
export async function hasApp() {
  if (!isAndroid) return false;
  if (inApp()) return true;
  try { return (await navigator.getInstalledRelatedApps()).some(a => a.id === APP); } catch { return false; }
}
/** Hands the app a ticket from the live server. Soon after a tap: Chrome opens another app only when a person asked for it. */
export const openScreen = ticket => { location.href = `intent://screen?ticket=${encodeURIComponent(ticket)}#Intent;scheme=humtaal;package=${APP};end`; };

// The Android app (see android/). It opens this same site full screen, and it can do what no browser on a phone can:
// share the phone's whole screen.
import { isAndroid } from './links.js';
import { session, store } from './storage.js';

const APP = 'me.sumitlabs.humtaal';
// The first page in the app says where it was opened, and since 7.6.0 the app says its version in the address (App.kt). After an
// invite link that's the address of the page before this one. That we're in the app is kept for this tab only, because Chrome and
// the app share everything else. Its version is kept for good: opened by "Share" in another app, the address doesn't have it.
const before = document.referrer.startsWith(`${location.origin}/`) ? document.referrer : '';
const version = [location.href, before].map(from => /[?&]app=(\d{5,7})(?=[&#]|$)/.exec(from)?.[1]).find(Boolean);
if (version) store.set('jam:appversion', version);
if (version || document.referrer.startsWith(`android-app://${APP}`)) session.set('jam:app', '1');
/** Which version of the app we're in, as in 70600 for 7.6.0. 0 in a browser, and in an app that doesn't say. */
export const appVersion = () => (inApp() && Number(store.get('jam:appversion'))) || 0;
/** Are we inside the app right now? */
export const inApp = () => session.get('jam:app') === '1';
/** Is the app on this phone? Chrome can tell, for an app that says it belongs to this site. */
export async function hasApp() {
  if (!isAndroid) return false;
  if (inApp()) return true;
  try { return (await navigator.getInstalledRelatedApps()).some(a => a.id === APP); } catch { return false; }
}
const BATTERY = 90000; // 9.0.0, the first app that can
/** Android's own page about the browser that plays the music, two taps from "Unrestricted". Only the app can open it, after a tap. */
export const canOpenBattery = () => appVersion() >= BATTERY;
export const openBattery = () => { location.href = `intent://battery#Intent;scheme=humtaal;package=${APP};end`; };
/** Hands the app a ticket from the live server. Soon after a tap: Chrome opens another app only when a person asked for it. */
export const openScreen = ticket => { location.href = `intent://screen?ticket=${encodeURIComponent(ticket)}#Intent;scheme=humtaal;package=${APP};end`; };

// Opening a microphone without losing the music.
//
// Android treats an open microphone as a phone call, and Bluetooth earbuds have two links: one for music, one for calls.
// While the call link is open, the music link is parked. A song that was already playing stays on the music link, so
// you'd hear your friends but no music. (Chromium: media/audio/android/audio_manager_android.cc)
//
// So with earbuds you talk into the phone's own microphone, with echo cancelling off, because that's what makes it a
// call. The music keeps its full sound, and there's no echo to cancel: what you hear is in your ears.
import { isAndroid } from './links.js';

const TALK = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const earbuds = d => /bluetooth/i.test(d.label);
// Chrome on phones has a few fixed names for microphones. One with another name, or with none, could belong to earbuds, too.
const known = d => earbuds(d) || /^default\b|speakerphone|earpiece|wired|usb|built-?in|internal/i.test(d.label);
const phoneItself = list => list.find(d => /speakerphone/i.test(d.label)) || list.find(d => /earpiece|built-?in|internal/i.test(d.label) && !earbuds(d));
const open = audio => navigator.mediaDevices.getUserMedia({ audio });
const close = stream => stream.getTracks().forEach(t => t.stop());
const all = async () => { try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch { return []; } };

/**
 * Opens a microphone for talking, or a raw one for measuring. `id` is one the person picked from the list.
 * `earbuds`: Bluetooth earbuds are connected. `call`: the phone is in call mode now, so sounds that start now belong to a call.
 * `moved`: sounds that were playing may be heard nowhere now, so they have to start again.
 */
export async function openMicrophone({ id = '', raw = false, list = null } = {}) {
  const now = list || (isAndroid ? await all() : []), picked = now.find(d => d.deviceId === id && id !== 'default'), buds = now.some(earbuds);
  const own = picked && !earbuds(picked) ? picked : phoneItself(now);
  if (buds && own && !(picked && earbuds(picked))) {
    try { return { stream: await open({ ...(raw ? RAW : { ...TALK, echoCancellation: false }), deviceId: { exact: own.deviceId } }), earbuds: true, call: false, moved: false }; } catch (e) { if (e.name === 'NotAllowedError') throw e; }
  }
  const stream = await open({ ...(raw ? RAW : TALK), ...(id ? { deviceId: { exact: id } } : {}) });
  if (!isAndroid) return { stream, earbuds: false, call: false, moved: false };
  // The first time, microphones have no names until one is open. Were there earbuds all along?
  const after = await all();
  if (!id && !buds && !list && after.some(earbuds)) { close(stream); return openMicrophone({ raw, list: after }); }
  return { stream, earbuds: buds, call: !raw, moved: !raw && (buds || !after.length || !after.every(known)) };
}

/** The microphones to choose from, by names people know. */
export async function microphones() {
  const list = await all();
  if (!list.some(earbuds) || !isAndroid) return list.map((d, i) => ({ id: d.deviceId, name: d.label || `Microphone ${i + 1}` }));
  const own = phoneItself(list);
  return list.filter(d => d === own || (d.deviceId !== 'default' && !/earpiece/i.test(d.label))).map(d => ({ id: d.deviceId, name: d === own ? 'This phone' : earbuds(d) ? 'Earbuds (music in call quality)' : d.label }));
}

/** Calls fn when earbuds come or go while a microphone is open. Android doesn't tell pages, so it's looked up. Returns a way to stop. */
export function watchEarbuds(fn) {
  if (!isAndroid) return () => {};
  let had = null;
  const look = async () => {
    const list = await all();
    if (!list.some(d => d.label)) return;
    const has = list.filter(d => earbuds(d) || !known(d)).length;
    if (had !== null && has !== had) fn();
    had = has;
  };
  const timer = setInterval(look, 2000);
  look();
  return () => clearInterval(timer);
}

/** Voices and shared screens start again, so that the phone sends them where sounds go now. */
export async function restartStreams() {
  const live = [...document.querySelectorAll('audio, video')].filter(e => !e.muted && e.srcObject?.getAudioTracks().length).map(e => [e, e.srcObject]);
  for (const [e] of live) e.srcObject = null;
  await new Promise(r => setTimeout(r, 300)); // the phone needs a moment to change over
  for (const [e, stream] of live) if (e.isConnected && !e.srcObject) { e.srcObject = stream; e.play().catch(() => {}); }
}

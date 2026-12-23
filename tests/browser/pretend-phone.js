// A pretend Android phone with Bluetooth earbuds, for the one thing no test computer has: where its sound goes.
// It follows Chrome's own code (media/audio/android/audio_manager_android.cc):
//   - opening a microphone picks one device for calls: the one asked for by name, else the earbuds, else the loudspeaker
//   - echo cancelling on the first open microphone puts the phone in call mode, until the last one closes
//   - a sound counts as music or as part of a call from the moment its output opens. Nobody looks again later
//   - earbuds have a music link and a call link. While the call link is in use, the music link is parked
//   - a page isn't told when earbuds connect
// window.__phone.where(element) says where that sound is heard.
{
  const NAMES = { default: 'Default', speakerphone: 'Speakerphone', earpiece: 'Headset earpiece', bluetooth: 'Bluetooth headset' };
  const phone = window.__phone = { earbuds: false, calling: false, device: 'speakerphone', asked: '', opened: [], allowed: false, nameless: false };
  const mics = new Set(), kinds = new Map(), stale = new WeakSet(), from = new WeakMap();
  const devices = () => ['default', 'speakerphone', 'earpiece', ...(phone.earbuds ? ['bluetooth'] : [])];
  const pick = () => { phone.device = phone.asked && phone.asked !== 'default' ? phone.asked : phone.earbuds ? 'bluetooth' : 'speakerphone'; };
  const md = navigator.mediaDevices, realOpen = md.getUserMedia.bind(md);
  md.enumerateDevices = async () => devices().map(id => ({ kind: 'audioinput', groupId: '', deviceId: phone.allowed ? id : '', label: phone.allowed && !phone.nameless ? NAMES[id] : '' })).slice(0, phone.allowed ? 9 : 1);
  md.addEventListener = () => {}; // Android has no devicechange
  md.getUserMedia = async want => {
    if (!want.audio) return realOpen(want);
    const a = want.audio === true ? {} : want.audio, id = a.deviceId?.exact || a.deviceId || '';
    if (id && !devices().includes(id)) throw new DOMException('no such microphone', 'OverconstrainedError');
    const stream = await realOpen({ audio: true }), [track] = stream.getAudioTracks(), stop = track.stop.bind(track);
    phone.allowed = true;
    phone.asked = id; pick();
    if (!mics.size && a.echoCancellation !== false) phone.calling = true;
    mics.add(track);
    phone.opened.push({ device: phone.device, echo: a.echoCancellation !== false });
    track.stop = () => { stop(); mics.delete(track); if (!mics.size) { phone.calling = false; phone.asked = ''; phone.device = 'speakerphone'; } };
    track.getSettings = () => ({ deviceId: id || 'default' });
    return stream;
  };
  // Outputs: a new source means a new output, opened when it starts to play.
  for (const key of ['src', 'srcObject']) {
    const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, key);
    Object.defineProperty(HTMLMediaElement.prototype, key, { ...d, set(v) { stale.add(this); from.set(this, 0); d.set.call(this, v); } });
  }
  document.addEventListener('playing', ({ target }) => { if (!kinds.has(target) || stale.has(target)) { stale.delete(target); kinds.set(target, phone.calling ? 'call' : 'music'); } }, true);
  phone.where = target => {
    const kind = kinds.get(target), call = mics.size && phone.device === 'bluetooth';
    if (!kind) return 'not opened';
    if (kind === 'lost') return 'nowhere';
    if (kind === 'music') return call ? 'nowhere' : phone.earbuds ? 'earbuds' : 'loudspeaker';
    return !mics.size ? 'earpiece' : phone.device === 'bluetooth' ? 'earbuds, as a call' : 'loudspeaker';
  };
  // Bluetooth is late: after each start or jump, the first sound comes out this many seconds later, and the player's clock says so.
  phone.late = 0;
  const clock = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { ...clock,
    get() { const t = clock.get.call(this); return this.id === 'jamAudio' && phone.late ? Math.max(Math.min(t, from.get(this) ?? 0), t - phone.late) : t; },
    set(v) { from.set(this, v); clock.set.call(this, v); } });
  phone.jumps = 0;
  document.addEventListener('seeking', e => { if (e.target.id === 'jamAudio') phone.jumps++; }, true);
  phone.music = () => phone.where(document.querySelector('#jamAudio'));
  /** Friends' voices and shared screens: everything live that makes a sound. */
  phone.voices = () => [...new Set([...document.querySelectorAll('audio, video')].filter(e => !e.muted && e.srcObject?.getAudioTracks().length).map(phone.where))].join();
  phone.rename = name => { NAMES.bluetooth = name; };
  /** The way out broke without anyone noticing: the player runs on, silently. */
  phone.lose = () => kinds.set(document.querySelector('#jamAudio'), 'lost');
  phone.connect = () => { phone.earbuds = true; if (mics.size) pick(); };
  phone.disconnect = () => { phone.earbuds = false; if (phone.asked === 'bluetooth') phone.asked = ''; if (mics.size) pick(); };
}

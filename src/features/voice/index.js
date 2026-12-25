// Voice chat: real peer-to-peer audio (WebRTC) between everyone who joins voice, up to 8 people.
// Uses the room's STUN/TURN settings; no extra service needed. The server only relays the setup
// messages, and only between people in the same room. The music keeps playing: utils/microphone.js sees to that.
// Listens: render, people:drawn, room:left, room:rejoined
import './voice.css';
import { $, $$, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, userById } from '../../core/state.js';
import { socket, ask } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { microphones, openMicrophone, watchEarbuds } from '../../utils/microphone.js';
import { afterMicrophone } from '../../engine/index.js';
import { isBlocked } from '../safety/index.js';

let stream = null;              // my microphone
let how = {}, picked = '';      // how it was opened (earbuds? call mode?), and which one I chose from the list
let unwatch = null, changing = null;
let muted = false;
const peers = new Map();        // socket id -> { pc, audio, meter }
let audioCtx = null;
let meterTimer = null;
const speaking = new Set();
const send = (to, data) => socket.emit('rtc:signal', { to, data: { ...data, ch: 'voice' } });
const ice = () => ({ iceServers: S.config.iceServers });
const inVoice = () => !!stream;

function setState(text) { setText($('#voiceState'), text); }
function renderBox() {
  const live = inVoice();
  $('#voiceBox').classList.toggle('live', live);
  $('#voiceControls').hidden = !live;
  $('#voiceJoin').hidden = live;
  const others = (S.room?.voice || []).filter(id => id !== socket.id).length;
  if (live) setState(muted ? 'You’re muted' : others ? `In voice with ${others} ${others === 1 ? 'person' : 'people'}` : 'In voice. Waiting for others to join.');
  else setState(S.room?.voice?.length ? `${S.room.voice.length} in voice. Join them.` : 'Talk over the music. Up to 8 people.');
  $('#voiceMute').textContent = muted ? 'Unmute' : 'Mute';
  $('#voiceMute').setAttribute('aria-pressed', String(muted));
  drawTalk();
  $('#voiceNote').hidden = !live || !how.earbuds;
  setText($('#voiceNote'), how.call ? 'Your earbuds’ microphone is on. Until you leave voice, music sounds like a phone call.' : 'You’re talking into the phone, so your earbuds keep the music’s full sound. On a speaker, mute yourself to avoid an echo.');
}

// ---------- speaking indicator ----------
function meterFor(id, mediaStream) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const src = audioCtx.createMediaStreamSource(mediaStream);
    const an = audioCtx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    return { id, an, buf: new Float32Array(an.fftSize), loudAt: 0 };
  } catch { return null; }
}
const meters = new Map();
function startMeters() {
  if (meterTimer) return;
  meterTimer = setInterval(() => {
    for (const [id, m] of meters) {
      m.an.getFloatTimeDomainData(m.buf);
      let sum = 0;
      for (const v of m.buf) sum += v * v;
      // About -38 dB: speech is well above it, room noise (after noise suppression) well below.
      if (Math.sqrt(sum / m.buf.length) > 0.0125 && !(id === socket.id && muted)) m.loudAt = performance.now();
      const loud = performance.now() - m.loudAt < 400; // hold briefly so the ring doesn't flicker between words
      if (loud !== speaking.has(id)) { if (loud) speaking.add(id); else speaking.delete(id); markSpeaking(); }
    }
  }, 150);
}
function markSpeaking() {
  emit('talking', { from: 'voice', ids: [...speaking] });
  $$('#peopleList li').forEach(li => li.classList.toggle('talking', speaking.has(li.dataset.id)));
}
on('people:drawn', markSpeaking);
on('blocked:change', () => { for (const [id, p] of peers) p.audio.muted = isBlocked(userById(id)); });

// ---------- connections ----------
function connect(id, initiator) {
  if (peers.has(id)) return peers.get(id);
  const pc = new RTCPeerConnection(ice());
  const audio = el('audio');
  audio.autoplay = true;
  audio.muted = isBlocked(userById(id));
  audio.dataset.peer = id;
  document.body.append(audio);
  const peer = { pc, audio };
  peers.set(id, peer);
  stream.getTracks().forEach(t => pc.addTrack(t, stream));
  pc.onicecandidate = e => e.candidate && send(id, { kind: 'ice', candidate: e.candidate });
  pc.ontrack = e => {
    audio.srcObject = e.streams[0];
    audio.play().catch(() => {});
    const m = meterFor(id, e.streams[0]);
    if (m) meters.set(id, m);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') {
      toast(S.config.turn ? 'Lost the voice connection to someone. Reconnecting…' : 'Your network blocked voice to someone. The room’s owner can add a TURN server to fix this.', { ms: 6000 });
      drop(id);
    }
  };
  if (initiator) pc.createOffer().then(o => pc.setLocalDescription(o)).then(() => send(id, { kind: 'offer', sdp: pc.localDescription }));
  return peer;
}
function drop(id) {
  const p = peers.get(id);
  if (!p) return;
  p.pc.close();
  p.audio.remove();
  peers.delete(id);
  meters.delete(id);
  speaking.delete(id);
  markSpeaking();
}

let chain = Promise.resolve();
socket.on('rtc:signal', ({ from, data }) => {
  if (data?.ch !== 'voice') return;
  chain = chain.then(async () => {
    if (!inVoice()) return;
    if (data.kind === 'offer') {
      const { pc } = connect(from, false);
      await pc.setRemoteDescription(data.sdp);
      await pc.setLocalDescription(await pc.createAnswer());
      send(from, { kind: 'answer', sdp: pc.localDescription });
    } else if (data.kind === 'answer') {
      await peers.get(from)?.pc.setRemoteDescription(data.sdp);
    } else if (data.kind === 'ice') {
      await peers.get(from)?.pc.addIceCandidate(data.candidate).catch(() => {});
    }
  }).catch(e => console.warn('voice', e));
});

// ---------- joining and leaving ----------
async function listMics() {
  const mics = await microphones(), current = stream?.getAudioTracks()[0]?.getSettings().deviceId;
  $('#voiceMic').replaceChildren(...mics.map(({ id, name }) => {
    const o = el('option', null, name);
    o.value = id;
    o.selected = id === current;
    return o;
  }));
  $('#voiceMic').hidden = mics.length < 2;
}

async function join() {
  // Start the audio meter inside the tap, so the browser lets it run.
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume().catch(() => {}); } catch { /* no meter */ }
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) return toast('This browser can’t do voice chat. Try Chrome, Edge, Firefox or Safari.');
  $('#voiceJoin').disabled = true;
  setState('Asking for your microphone…');
  try {
    how = await openMicrophone();
    stream = how.stream;
  } catch (e) {
    $('#voiceJoin').disabled = false;
    stream = null;
    renderBox();
    return toast(e.name === 'NotAllowedError' ? 'Microphone blocked. Allow it in your browser’s site settings, then try again.'
      : e.name === 'NotFoundError' ? 'No microphone found. Plug one in and try again.' : 'Couldn’t start your microphone.', { ms: 6000 });
  }
  const r = await ask('voice:join', {});
  $('#voiceJoin').disabled = false;
  if (!r?.ok) { shut(); renderBox(); return toast(r?.error || 'Couldn’t join voice.'); }
  muted = false;
  const m = meterFor(socket.id, stream);
  if (m) meters.set(socket.id, m);
  startMeters();
  // The newcomer calls everyone already in voice.
  r.peers.forEach(id => connect(id, true));
  renderBox();
  listMics();
  unwatch = watchEarbuds(() => { picked = ''; changeMic(); });
  setTimeout(() => { if (inVoice()) afterMicrophone({ changed: how.moved || how.earbuds }); }, how.moved ? 0 : 700);
}
/** Closes the microphone. In call mode, sounds that started meanwhile would now come out of the ear speaker, so they start again. */
function shut() {
  const { call } = how;
  stream.getTracks().forEach(t => t.stop());
  stream = null; how = {}; picked = '';
  unwatch?.(); unwatch = null;
  setTimeout(() => { if (!inVoice()) afterMicrophone({ changed: call }); }, 300);
}
function leave({ tell = true } = {}) {
  if (!inVoice()) return;
  [...peers.keys()].forEach(drop);
  shut();
  meters.clear(); speaking.clear(); markSpeaking();
  clearInterval(meterTimer); meterTimer = null;
  if (tell) socket.emit('voice:leave');
  renderBox();
}
function toggleMute() {
  if (!inVoice()) return;
  muted = !muted;
  stream.getAudioTracks().forEach(t => { t.enabled = !muted; });
  renderBox();
}
/** Another microphone, or the same one opened another way because earbuds came or went. */
function changeMic() {
  changing = (changing || Promise.resolve()).then(async () => {
    if (!inVoice()) return;
    const before = how;
    stream.getTracks().forEach(t => t.stop()); // first: a phone only leaves call mode once every microphone is closed
    try { how = await openMicrophone({ id: picked }); } catch {
      try { picked = ''; how = await openMicrophone(); toast('Couldn’t switch to that microphone.'); } catch { leave(); return toast('Your microphone went away, so you left voice.'); }
    }
    if (!inVoice()) return how.stream.getTracks().forEach(t => t.stop()); // left meanwhile
    stream = how.stream;
    const [track] = stream.getAudioTracks();
    track.enabled = !muted;
    for (const { pc } of peers.values()) pc.getSenders().find(s => s.track?.kind === 'audio')?.replaceTrack(track).catch(() => {});
    meters.set(socket.id, meterFor(socket.id, stream));
    renderBox(); listMics();
    if (before.earbuds || how.earbuds || how.moved) afterMicrophone({ changed: true });
  });
}

// The microphone in the deck: joins voice, then turns your microphone on and off. On air it's the show's microphone.
function drawTalk() {
  const b = $('#talkBtn'), air = !$('#airMute').hidden, on_ = air ? $('#airMute').getAttribute('aria-pressed') !== 'true' : inVoice() && !muted;
  b.setAttribute('aria-pressed', String(on_));
  b.setAttribute('aria-label', on_ ? 'Mute yourself' : air || inVoice() ? 'Turn your microphone on' : 'Talk to everybody here');
}
$('#talkBtn').onclick = () => { if (!$('#airMute').hidden) { $('#airMute').click(); return drawTalk(); } if (inVoice()) toggleMute(); else join(); };
$('#voiceJoin').onclick = join;
$('#voiceLeave').onclick = () => leave();
$('#voiceMute').onclick = toggleMute;
$('#voiceMic').onchange = e => { picked = e.target.value; changeMic(); };
navigator.mediaDevices?.addEventListener?.('devicechange', () => inVoice() && listMics());
socket.on('voice:kicked', () => { leave({ tell: false }); toast('The host muted you, so you left voice.'); });

on('render', () => {
  // Someone left voice: hang up on them.
  if (inVoice()) for (const id of peers.keys()) if (!S.room.voice?.includes(id)) drop(id);
  renderBox();
});
on('room:left', () => leave({ tell: false }));
// Our connection changed (new socket id): the others knew us by the old one, so call them again.
on('room:rejoined', async () => {
  if (!inVoice()) return;
  [...peers.keys()].forEach(drop);
  const r = await ask('voice:join', {});
  if (!inVoice()) return;
  if (!r?.ok) { leave({ tell: false }); return toast(r?.error || 'Voice disconnected. Join again when you’re ready.'); }
  meters.clear();
  const m = meterFor(socket.id, stream);
  if (m) meters.set(socket.id, m);
  r.peers.forEach(id => connect(id, true));
  renderBox();
});

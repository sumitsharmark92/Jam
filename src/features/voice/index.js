// Voice chat: real peer-to-peer audio (WebRTC) between everyone who joins voice, up to 8 people.
// Uses the room's STUN/TURN settings; no extra service needed. The server only relays the setup
// messages, and only between people in the same room. Music keeps playing; echo cancellation is on.
// Listens: render, people:drawn, room:left, room:rejoined
import './voice.css';
import { $, $$, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { socket, ask } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';

let stream = null;              // my microphone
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
  $$('#peopleList li').forEach(li => li.classList.toggle('talking', speaking.has(li.dataset.id)));
}
on('people:drawn', markSpeaking);

// ---------- connections ----------
function connect(id, initiator) {
  if (peers.has(id)) return peers.get(id);
  const pc = new RTCPeerConnection(ice());
  const audio = el('audio');
  audio.autoplay = true;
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
async function getMic(deviceId) {
  return navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
}
async function listMics() {
  try {
    const mics = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
    const current = stream?.getAudioTracks()[0]?.getSettings().deviceId;
    $('#voiceMic').replaceChildren(...mics.map((d, i) => {
      const o = el('option', null, d.label || `Microphone ${i + 1}`);
      o.value = d.deviceId;
      o.selected = d.deviceId === current;
      return o;
    }));
    $('#voiceMic').hidden = mics.length < 2;
  } catch { /* device list unavailable */ }
}

async function join() {
  // Start the audio meter inside the tap, so the browser lets it run.
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume().catch(() => {}); } catch { /* no meter */ }
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) return toast('This browser can’t do voice chat. Try Chrome, Edge, Firefox or Safari.');
  $('#voiceJoin').disabled = true;
  setState('Asking for your microphone…');
  try {
    stream = await getMic();
  } catch (e) {
    $('#voiceJoin').disabled = false;
    stream = null;
    renderBox();
    return toast(e.name === 'NotAllowedError' ? 'Microphone blocked. Allow it in your browser’s site settings, then try again.'
      : e.name === 'NotFoundError' ? 'No microphone found. Plug one in and try again.' : 'Couldn’t start your microphone.', { ms: 6000 });
  }
  const r = await ask('voice:join', {});
  $('#voiceJoin').disabled = false;
  if (!r?.ok) { stream.getTracks().forEach(t => t.stop()); stream = null; renderBox(); return toast(r?.error || 'Couldn’t join voice.'); }
  muted = false;
  const m = meterFor(socket.id, stream);
  if (m) meters.set(socket.id, m);
  startMeters();
  // The newcomer calls everyone already in voice.
  r.peers.forEach(id => connect(id, true));
  renderBox();
  listMics();
}
function leave({ tell = true } = {}) {
  if (!inVoice()) return;
  [...peers.keys()].forEach(drop);
  stream.getTracks().forEach(t => t.stop());
  stream = null;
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
async function switchMic() {
  try {
    const next = await getMic($('#voiceMic').value);
    const track = next.getAudioTracks()[0];
    track.enabled = !muted;
    for (const { pc } of peers.values()) pc.getSenders().find(s => s.track?.kind === 'audio')?.replaceTrack(track);
    stream.getTracks().forEach(t => t.stop());
    stream = next;
    meters.set(socket.id, meterFor(socket.id, stream));
  } catch { toast('Couldn’t switch to that microphone.'); }
}

$('#voiceJoin').onclick = join;
$('#voiceLeave').onclick = () => leave();
$('#voiceMute').onclick = toggleMute;
$('#voiceMic').onchange = switchMic;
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

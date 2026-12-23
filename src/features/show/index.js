// A radio show. Hosts talk between and over the songs, everyone hears them, and the music dips while they speak.
// Listeners don't join anything: their phone asks each speaker for their voice (WebRTC, straight between browsers).
// Listens: render, show:menu, room:left, room:rejoined, room:joining, people:drawn
import './show.css';
import { $, confirmDialog, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, nameOf, userById } from '../../core/state.js';
import { ask, reply, socket } from '../../core/socket.js';
import { face } from '../../ui/faces.js';
import { knock } from '../../ui/knock.js';
import { toast } from '../../ui/toast.js';
import { changed } from '../../utils/changed.js';
import { meter, wakeMeters } from '../../utils/meter.js';
import { openMicrophone, restartVoices, watchEarbuds } from '../../utils/microphone.js';
import { every, pace } from '../../engine/ticker.js';
import { afterMicrophone, duckTo, local } from '../../engine/index.js';
import { needName } from '../me/index.js';

const MAX_LISTENERS = 30;          // one phone can't send its voice to a whole stadium
const ins = new Map();             // speaker -> { pc, audio, meter, loudAt, tries, timer }: voices I hear
const outs = new Map();            // listener -> connection: who hears me
let mic = null, mine = null, mineAt = 0, muted = false, blocked = false;
let how = {}, unwatch = null;      // how the microphone was opened: with earbuds around, in call mode?
let heard = false;                 // the room has seen me on air. Until then, my open microphone is only waiting for the server's yes
const send = (to, data) => socket.emit('rtc:signal', { to, data: { ...data, ch: 'show' } });
const connection = () => new RTCPeerConnection({ iceServers: S.config.iceServers });
const show = () => S.room?.show || null;
const airing = () => !!show()?.air.includes(socket.id);

// ---------- hearing ----------
function listen() {
  const air = show()?.air || [];
  for (const id of ins.keys()) if (!air.includes(id)) hangUp(id);
  if (local.remote || !window.RTCPeerConnection) return; // a phone that only adds songs stays silent
  for (const id of air) if (id !== socket.id && !ins.has(id)) want(id, 0);
}
function want(id, tries) {
  const c = { pc: null, audio: null, meter: null, loudAt: 0, tries, timer: 0 };
  ins.set(id, c);
  send(id, { kind: 'want' });
  c.timer = setTimeout(() => { if (ins.get(id) === c && !c.audio) again(id); }, 9000);
}
function again(id) {
  const tries = (ins.get(id)?.tries || 0) + 1;
  hangUp(id);
  if (!show()?.air.includes(id)) return;
  if (tries < 4) return want(id, tries);
  ins.set(id, { tries, loudAt: 0 }); // give up quietly; the music goes on
  toast(`Couldn’t connect to ${nameOf(id)}’s voice from this network. You still hear the music.`, { ms: 6000 });
}
function hangUp(id) {
  const c = ins.get(id);
  if (!c) return;
  clearTimeout(c.timer);
  c.pc?.close(); c.meter?.stop(); c.audio?.remove();
  ins.delete(id);
}

// ---------- speaking ----------
async function openMic() {
  wakeMeters();
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) { toast('This browser can’t do this. Try Chrome, Edge, Firefox or Safari.'); return false; }
  try { how = await openMicrophone(); mic = how.stream; } catch (e) {
    mic = null;
    toast(e.name === 'NotAllowedError' ? 'Microphone blocked. Allow it in your browser’s site settings, then try again.' : e.name === 'NotFoundError' ? 'No microphone found.' : 'Couldn’t start your microphone.', { ms: 6000 });
    return false;
  }
  muted = false;
  mine = meter(mic);
  mic.getAudioTracks()[0].addEventListener('ended', () => leave());
  unwatch = watchEarbuds(changeMic);
  if (how.earbuds && how.call) renew(); else setTimeout(() => { if (mic) afterMicrophone({ changed: how.earbuds }); }, 700);
  return true;
}
/** Voices and music start again, for when the phone sends sounds somewhere else now (utils/microphone.js). */
async function renew() { await restartVoices([...ins.values()].map(c => c.audio)); afterMicrophone({ changed: true }); }
/** Earbuds came or went: the microphone opens another way. */
async function changeMic() {
  if (!mic) return;
  mic.getTracks().forEach(t => t.stop());
  try { how = await openMicrophone(); } catch { return leave(); }
  if (!mic) return how.stream.getTracks().forEach(t => t.stop()); // off air meanwhile
  mic = how.stream;
  const [track] = mic.getAudioTracks();
  track.enabled = !muted;
  track.addEventListener('ended', () => leave());
  mine?.stop(); mine = meter(mic);
  for (const pc of outs.values()) pc.getSenders()[0]?.replaceTrack(track).catch(() => {});
  renew();
}
function closeMic() {
  if (mic) { const { call } = how; unwatch?.(); unwatch = null; how = {}; setTimeout(() => { if (!mic) afterMicrophone({ changed: call }); }, 500); }
  mic?.getTracks().forEach(t => t.stop());
  mine?.stop();
  mic = mine = null;
  for (const pc of outs.values()) pc.close();
  outs.clear();
  heard = false;
}
async function goOnAir(event) {
  if (mic || !await openMic()) return;
  const r = await ask(event);
  if (!r?.ok) { closeMic(); return reply(r); }
  draw();
}
function leave({ tell = true } = {}) { if (!mic) return; closeMic(); if (tell) ask('show:leave'); draw(); }
export const startShow = () => needName('Listeners will see this name.', async () => {
  if (await confirmDialog({ title: 'Go on air?', text: 'Everyone in this room will hear you. The music gets quieter while you talk, and listeners can ask to speak. Headphones keep the music out of your microphone.', yes: 'Go on air' })) goOnAir('show:start');
});
export async function endShow() { if (await confirmDialog({ title: 'End the show?', text: 'The music and the room carry on.', yes: 'End the show' })) { closeMic(); reply(await ask('show:end')); } }

let chain = Promise.resolve();
socket.on('rtc:signal', ({ from, data }) => {
  if (data?.ch !== 'show') return;
  chain = chain.then(async () => {
    if (data.kind === 'want') {
      if (!mic) return; // not ready yet: they'll ask again
      outs.get(from)?.close();
      if (outs.size >= MAX_LISTENERS && !outs.has(from)) return send(from, { kind: 'full' });
      const pc = connection();
      outs.set(from, pc);
      pc.addTrack(mic.getAudioTracks()[0], mic);
      const [s] = pc.getSenders(), p = s.getParameters();
      if (p.encodings?.length) { p.encodings[0].maxBitrate = 32000; s.setParameters(p).catch(() => {}); } // plenty for a voice, and kind to the speaker's data
      pc.onicecandidate = e => e.candidate && send(from, { kind: 'ice', way: 'out', candidate: e.candidate });
      pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState) && outs.get(from) === pc) { pc.close(); outs.delete(from); } };
      await pc.setLocalDescription(await pc.createOffer());
      send(from, { kind: 'offer', sdp: pc.localDescription });
    } else if (data.kind === 'offer') {
      const c = ins.get(from);
      if (!c || !show()?.air.includes(from)) return;
      c.pc?.close();
      const pc = c.pc = connection();
      pc.onicecandidate = e => e.candidate && send(from, { kind: 'ice', way: 'in', candidate: e.candidate });
      pc.ontrack = ({ streams }) => {
        c.audio?.remove();
        c.audio = document.createElement('audio');
        c.audio.srcObject = streams[0];
        c.audio.dataset.speaker = from;
        document.body.append(c.audio);
        c.audio.play().catch(() => { blocked = true; draw(); });
        c.meter = meter(streams[0]);
      };
      pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' && c.pc === pc) again(from); };
      await pc.setRemoteDescription(data.sdp);
      await pc.setLocalDescription(await pc.createAnswer());
      send(from, { kind: 'answer', sdp: pc.localDescription });
    } else if (data.kind === 'answer') await outs.get(from)?.setRemoteDescription(data.sdp);
    else if (data.kind === 'ice') await (data.way === 'out' ? ins.get(from)?.pc : outs.get(from))?.addIceCandidate(data.candidate).catch(() => {});
    else if (data.kind === 'full' && ins.has(from)) { clearTimeout(ins.get(from).timer); toast('More people are listening than one phone can reach, so you hear the music without the talking.', { ms: 6000 }); }
  }).catch(e => console.info('show', e.message));
});
socket.on('user:left', ({ id }) => { outs.get(id)?.close(); outs.delete(id); });

// ---------- the music dips while someone talks ----------
every(120, () => {
  if (!show()) return;
  const now = performance.now();
  for (const c of ins.values()) if (c.meter?.level() > 0.012) c.loudAt = now;
  if (mine && !muted && mine.level() > 0.02) mineAt = now;
  const loud = id => now - (id === socket.id ? mineAt : ins.get(id)?.loudAt || 0) < 350, talking = [mineAt, ...[...ins.values()].map(c => c.loudAt)].some(t => t && now - t < 900);
  duckTo(talking ? 0.2 : 1);
  if (document.hidden) return;
  $('#onAir').classList.toggle('talk', talking);
  [...$('#airFaces').children].forEach(f => f.classList.toggle('speaking', loud(f.dataset.id)));
});

// ---------- who's on, and who wants to be ----------
const seen = new Set(); // hands a host has already been told about
function draw() {
  const s = show(), box = $('#onAir');
  box.hidden = !s;
  if (!s) return;
  const on_ = airing(), waitingFor = s.asks.length, asked = s.asks.includes(socket.id);
  if (changed('air', s.air.map(id => [id, userById(id)?.name, userById(id)?.face]))) {
    $('#airFaces').replaceChildren(...s.air.map(id => { const f = face(userById(id) || { name: '?' }, 32); f.dataset.id = id; return f; }));
  }
  const names = s.air.map(id => (id === socket.id ? 'You' : nameOf(id)));
  setText($('#airText'), S.isCtl && waitingFor ? `${waitingFor} ${waitingFor === 1 ? 'wants' : 'want'} to speak` : names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and '));
  $('#airHear').hidden = !blocked;
  $('#airAsk').hidden = on_ || S.isCtl || local.remote;
  setText($('#airAsk span'), asked ? 'Hand up' : 'Ask to speak');
  $('#airAsk').setAttribute('aria-pressed', String(asked));
  $('#airMute').hidden = !on_ || !mic;
  $('#airMute').textContent = muted ? 'Unmute' : 'Mute';
  $('#airMute').setAttribute('aria-pressed', String(muted));
  $('#airLeave').hidden = !on_ || S.isCtl;
}
on('render', () => {
  const s = show();
  pace(s ? 100 : 250);
  if (airing()) heard = true; else if (heard) closeMic(); // off air means the microphone is off, however it came about
  if (!s) { for (const id of ins.keys()) hangUp(id); seen.clear(); blocked = false; duckTo(1); draw(); return; }
  listen();
  draw();
  if (!S.isCtl) return;
  for (const id of seen) if (!s.asks.includes(id)) seen.delete(id);
  for (const id of s.asks) if (!seen.has(id) && userById(id)) {
    seen.add(id);
    knock({ who: userById(id), text: 'wants to speak', yes: 'Put on air' }).then(a => { if (a !== 'late' && show()?.asks.includes(id)) ask('show:air', { id, on: a === 'yes' }).then(reply); });
  }
});
$('#airAsk').onclick = async () => {
  if (show()?.asks.includes(socket.id)) return ask('show:ask', { on: false }).then(reply);
  needName('The host will see this name.', async () => { const r = await ask('show:ask'); if (r?.ok) toast('Your hand is up. Your microphone stays off until you’re on air.'); else reply(r); });
};
$('#airMute').onclick = () => { muted = !muted; mic?.getAudioTracks().forEach(t => { t.enabled = !muted; }); draw(); };
$('#airLeave').onclick = () => leave();
$('#airHear').onclick = () => { wakeMeters(); blocked = false; for (const c of ins.values()) c.audio?.play().catch(() => { blocked = true; }); draw(); };
socket.on('show:invited', async ({ by }) => {
  const host = S.room?.users.find(u => u.name === by) || { name: by };
  const a = await knock({ who: host, text: 'puts you on air. Everyone in the room will hear you.', yes: 'Turn on my microphone', onYes: () => goOnAir('show:join') });
  if (a !== 'yes') ask('show:ask', { on: false });
});
socket.on('show:off', ({ by }) => { if (!mic) return; closeMic(); toast(`${by} took you off air. Thanks for speaking!`); draw(); });
/** For the People list. */
export const airItem = u => (!S.isCtl || !show() || u.id === socket.id ? null : show().air.includes(u.id)
  ? { label: 'Take off air', icon: 'mic', run: () => ask('show:air', { id: u.id, on: false }).then(reply) } : { label: 'Put on air', icon: 'mic', run: () => ask('show:air', { id: u.id }).then(reply) });
on('room:joining', wakeMeters);
on('room:left', () => { closeMic(); for (const id of [...ins.keys()]) hangUp(id); seen.clear(); duckTo(1); pace(); draw(); });
// A new connection id: whoever was on air says so again, and everyone asks for the voices afresh.
socket.on('disconnect', () => { heard = false; });
on('room:rejoined', async () => {
  for (const id of [...ins.keys()]) hangUp(id);
  if (!mic) return listen();
  for (const pc of outs.values()) pc.close();
  outs.clear();
  if (!airing()) { const r = await ask(S.isCtl ? 'show:start' : 'show:join'); if (!r?.ok) leave({ tell: false }); }
  listen();
});

// Screen sharing: straight from a laptop, or from a phone with the Android app, to each viewer (WebRTC).
// Never starts by itself: a note about privacy first, then the browser's own picker. On a phone the app does both (see
// android/): this page only gets it a ticket, and from then on the app is in the room by itself (server/rooms/screen.js).
// Listens: render, room:entered, room:rejoined, room:left, screen:press (the same as the button, from other pages)
import './share.css';
import { $, btn, confirmDialog, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, nameOf } from '../../core/state.js';
import { phone } from '../../core/views.js';
import { ask, socket } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { isAndroid, isPhone, isIOS } from '../../utils/links.js';
import { hasApp, openScreen } from '../../utils/android.js';
import { session } from '../../utils/storage.js';
import { bigView } from './big.js';

let mine = null, warned = false;
const viewers = new Map(); // viewer id -> connection, while I'm sharing
let recv = null, recvFrom = null, tries = 0, asking = 0, chain = Promise.resolve();
const send = (to, data) => socket.emit('rtc:signal', { to, data });
const ice = () => ({ iceServers: S.config.iceServers });
/** A phone of mine is showing its screen, whichever of my devices this is. */
const myPhone = () => !!S.room?.sharer && S.room.sharer.pid === S.myPid;
/** It's this very phone: no need to watch it here. */
const itsMe = id => id === socket.id || session.get('jam:screen') === id;
const sharer = () => S.room?.sharer?.name || nameOf(S.room?.sharerId);

// ---------- where a shared screen is shown ----------
// On the stage, in place of the cover. Your own preview, or a screen shared while a YouTube video is on
// (which must stay uncovered), goes small beside the chat instead. It never lies on top of anything.
let win = null, wanted = false; // wanted: "Big view" was tapped before the picture was here
function place() {
  const small = !!mine || S.room?.media?.type === 'youtube';
  document.body.classList.toggle('screening', !!win && !small);
  if (win && !win.big?.on) {
    const home = !small ? $('#stage') : phone.matches ? $('.now-info') : $('#side');
    if (win.box.parentElement !== home) { if (small) home.prepend(win.box); else home.append(win.box); if (win.video.srcObject) win.video.play().catch(() => {}); }
    win.box.classList.toggle('small', small);
  }
  emit('screen:placed');
}
phone.addEventListener('change', () => win && place());
function show(label, stream, local = false) {
  if (!win) {
    const video = el('video'), text = el('span', 'grow cut');
    video.autoplay = true; video.playsInline = true;
    video.onresize = () => { if (video.videoHeight) document.documentElement.style.setProperty('--screen', (video.videoWidth / video.videoHeight).toFixed(4)); if (wanted) { wanted = false; win?.big.open(); } else win?.big.shape(); };
    const sound = btn('btn small', 'Turn on sound', () => { video.muted = false; video.play(); sound.hidden = true; }), row = el('div', 'row', text, sound);
    const wide = btn('btn small', 'Big view', null, { icon: 'big', small: true, aria: 'Shared screen, big view' });
    row.append(wide);
    const box = el('section', 'screen', video, row);
    box.setAttribute('aria-label', 'Shared screen');
    sound.hidden = true;
    win = { box, video, text, sound };
    win.big = bigView({ box, video, row, open: wide, back: place });
    place();
  }
  setText(win.text, label);
  if (win.video.srcObject !== stream) {
    win.video.srcObject = stream;
    win.video.muted = local; // never echo your own sound
    win.video.play().catch(() => { win.video.muted = true; win.video.play().catch(() => {}); win.sound.hidden = local; });
  }
}
function hide(step = true) { const was = win; win = null; was?.big.gone(step); was?.box.remove(); place(); }

// ---------- the button ----------
const canCapture = !!navigator.mediaDevices?.getDisplayMedia;
function draw() {
  const on_ = !!mine || myPhone(), other = S.room?.sharerId && S.room.sharerId !== socket.id && !on_;
  $('#shareBtn').disabled = !!other;
  setText($('#shareTitle'), on_ ? 'Stop sharing your screen' : 'Share your screen');
  setText($('#shareText'), other ? `${sharer()} is sharing now` : myPhone() ? 'Everyone sees your phone now' : on_ ? 'Everyone sees it now' : 'Everyone sees it live');
}
on('render', draw);
let placedFor = '';
on('render', () => { const t = S.room.media?.type; if (win && t !== placedFor) { placedFor = t; place(); } });
async function press() {
  if (mine) return stop();
  if (myPhone()) return socket.emit('screen:stop');
  if (S.room.sharerId) return toast(`${sharer()} is sharing right now.`);
  if (!canCapture && isAndroid) return withApp();
  if (!canCapture) return confirmDialog({ title: 'This browser can’t share its screen', text: isIOS ? 'iPhone and iPad browsers don’t allow it. Use Chrome, Edge or Firefox on a computer. You can still watch what others share.' : isPhone ? 'Phone browsers don’t allow it. Share from a computer instead. You can still watch what others share.' : 'Use Chrome, Edge or Firefox over a secure (https) connection.', yes: 'OK', no: 'Close' });
  if (!warned && !(await confirmDialog({ title: 'Before you share', text: 'Everyone in this room will see what you share, live. Close anything private first, like messages and passwords. You can stop at any time.', yes: 'Choose what to share' }))) return;
  warned = true;
  start();
}
$('#shareBtn').onclick = press;
on('screen:press', press);
/** A phone: the app asks what this page can't, and says which room will see the screen. */
async function withApp() {
  if (S.offline) return toast('Sharing your screen needs the internet.');
  if (!await hasApp()) {
    const from = S.config.androidApp;
    if (await confirmDialog({ title: 'Your phone’s screen', text: `Browsers on phones can’t share it, but the OneMeet app for Android can: everything you do on your phone, live for this room. You get it once, then Share asks for permission and starts.${from ? '' : ' You can still watch what others share.'}`, yes: from ? 'Get the app' : 'OK', no: 'Close' }) && from) window.open(`${from}${from.startsWith(location.origin) && S.roomCode ? `?room=${S.roomCode}` : ''}`, '_blank', 'noopener');
    return;
  }
  const r = await ask('screen:ticket');
  if (!r?.ok) return toast(r?.error || 'Couldn’t start sharing.');
  session.set('jam:screen', r.id);
  openScreen(r.ticket);
}

async function start() {
  try { mine = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } }, audio: true }); } catch { mine = null; return; } // cancelled
  mine.getVideoTracks()[0].addEventListener('ended', stop);
  const r = await ask('screen:start');
  if (!r?.ok) { mine.getTracks().forEach(t => t.stop()); mine = null; toast(r?.error || 'Couldn’t start sharing.'); } else show('You’re sharing your screen', mine, true);
  draw();
}
function stop() {
  if (!mine) return;
  mine.getTracks().forEach(t => t.stop());
  mine = null;
  viewers.forEach(pc => pc.close());
  viewers.clear();
  socket.emit('screen:stop');
  hide(); draw();
}

// ---------- watching ----------
function closeRecv() { clearTimeout(asking); recv?.close(); recv = null; recvFrom = null; if (!mine) hide(); }
function watch(id) { closeRecv(); recvFrom = id; tries = 0; request(); }
/** Asks for the picture, and asks again when nothing comes of it: a phone may be changing networks, or in a tunnel. */
function request() {
  if (!recvFrom || S.room?.sharerId !== recvFrom || tries++ > 20) return;
  const had = recv;
  send(recvFrom, { kind: 'request' });
  clearTimeout(asking);
  asking = setTimeout(() => { if (recv === had || recv?.connectionState === 'failed') request(); }, 5000);
}
/** Browsers can play stereo but don't say so by themselves, and then films and songs arrive in mono. */
const inStereo = ({ type, sdp }) => {
  const opus = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp)?.[1];
  return { type, sdp: sdp.replace(new RegExp(`a=fmtp:${opus} (?!.*stereo=1).*`), '$&;stereo=1;sprop-stereo=1;maxaveragebitrate=128000') };
};
async function onSignal(from, data) {
  if (data.kind === 'request') {
    if (!mine) return;
    viewers.get(from)?.close();
    const pc = new RTCPeerConnection(ice());
    viewers.set(from, pc);
    mine.getTracks().forEach(t => pc.addTrack(t, mine));
    pc.onicecandidate = e => e.candidate && send(from, { kind: 'ice', candidate: e.candidate });
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') { pc.close(); viewers.delete(from); } };
    for (const s of pc.getSenders()) if (s.track?.kind === 'video') {
      s.track.contentHint = 'detail'; // sharp text over smooth motion
      const p = s.getParameters();
      p.encodings = p.encodings?.length ? p.encodings : [{}];
      p.encodings[0].maxBitrate = 2_500_000;
      s.setParameters(p).catch(() => {});
    }
    await pc.setLocalDescription(await pc.createOffer());
    send(from, { kind: 'offer', sdp: pc.localDescription });
  } else if (data.kind === 'offer') {
    recv?.close();
    recvFrom = from;
    const pc = recv = new RTCPeerConnection(ice());
    let wasOn = false;
    pc.ontrack = e => show(`${sharer()} is sharing their screen`, e.streams[0]);
    pc.onicecandidate = e => e.candidate && send(from, { kind: 'ice', candidate: e.candidate });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') { wasOn = true; tries = 0; }
      if (pc.connectionState !== 'failed' || recv !== pc) return;
      if (wasOn) return request(); // it was there and is gone
      toast(S.config.turn ? 'Lost the shared screen. Trying again…' : 'Your network blocked the shared screen. The site’s owner can add a TURN server to fix this.', { ms: 6500 });
      if (S.config.turn) setTimeout(() => recvFrom === from && watch(from), 1500);
    };
    await pc.setRemoteDescription(data.sdp);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(inStereo(answer)).catch(() => pc.setLocalDescription(answer));
    send(from, { kind: 'answer', sdp: pc.localDescription });
  } else if (data.kind === 'answer') await viewers.get(from)?.setRemoteDescription(data.sdp);
  else if (data.kind === 'full' && from === recvFrom) toast(`${sharer()}’s phone can’t send its screen to more people.`, { ms: 6500 });
  else if (data.kind === 'ice') await (viewers.get(from) || (from === recvFrom ? recv : null))?.addIceCandidate(data.candidate).catch(() => {});
}
socket.on('rtc:signal', ({ from, data }) => { if (data && !data.ch) chain = chain.then(() => onSignal(from, data)).catch(e => console.info('screen', e.message)); });
socket.on('screen:started', ({ sharerId, name, pid }) => {
  if (S.room) { S.room.sharerId = sharerId; S.room.sharer = pid ? { pid, name } : null; emit('render'); }
  wanted = false;
  if (!itsMe(sharerId)) { toast(`${name} is sharing their screen`, { action: { label: 'Big view', run: () => { if (win) win.big.open(); else wanted = true; } } }); watch(sharerId); }
});
socket.on('screen:stopped', ({ sharerId }) => {
  if (S.room?.sharerId === sharerId) { S.room.sharerId = null; S.room.sharer = null; emit('render'); }
  if (recvFrom === sharerId) closeRecv(); else if (!mine) hide();
});
socket.on('user:left', ({ id }) => { viewers.get(id)?.close(); viewers.delete(id); });
const watchIfOn = () => { const { sharerId } = S.room; if (sharerId && !itsMe(sharerId)) watch(sharerId); };
on('room:entered', watchIfOn);
// A new connection: announce our share again, or stop if someone else took over.
on('room:rejoined', () => { if (mine) ask('screen:start').then(r => { if (!r?.ok) stop(); }); else watchIfOn(); });
on('room:left', () => { hide(false); stop(); closeRecv(); hide(); });

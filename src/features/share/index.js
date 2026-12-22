// Screen sharing: straight from a laptop to each viewer (WebRTC), or picture by picture from the Android app.
// Never starts by itself: a note about privacy first, then the browser's own picker.
// Listens: render, room:entered, room:rejoined, room:left, screen:open
import './share.css';
import { $, btn, confirmDialog, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, nameOf } from '../../core/state.js';
import { phone } from '../../core/views.js';
import { ask, socket } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { isPhone, isIOS } from '../../utils/links.js';
import { showTab } from '../shell/index.js';

let mine = null, android = false, warned = false;
const viewers = new Map(); // viewer id -> connection, while I'm sharing
let recv = null, recvFrom = null, chain = Promise.resolve();
const send = (to, data) => socket.emit('rtc:signal', { to, data });
const ice = () => ({ iceServers: S.config.iceServers });
const sharing = () => !!mine || android;

// ---------- where a shared screen is shown ----------
// On the stage, in place of the cover. Your own preview, or a screen shared while a YouTube video is on
// (which must stay uncovered), goes small beside the chat instead. It never lies on top of anything.
let win = null;
function place() {
  const small = !!mine || S.room?.media?.type === 'youtube';
  document.body.classList.toggle('screening', !!win && !small);
  if (win) {
    const home = !small ? $('#stage') : phone.matches ? $('.now-info') : $('#side');
    if (win.box.parentElement !== home) { if (small) home.prepend(win.box); else home.append(win.box); if (win.video.srcObject) win.video.play().catch(() => {}); }
    win.box.classList.toggle('small', small);
  }
  emit('screen:placed');
}
phone.addEventListener('change', () => win && place());
function show(label, { stream = null, frame = '', local = false } = {}) {
  if (!win) {
    const video = el('video'), img = el('img'), text = el('span', 'grow cut');
    video.autoplay = true; video.playsInline = true; img.alt = 'Shared phone screen';
    const sound = btn('btn small', 'Turn on sound', () => { video.muted = false; video.play(); sound.hidden = true; });
    const wide = btn('icon', '', () => { if (document.fullscreenElement) document.exitFullscreen(); else if (box.requestFullscreen) box.requestFullscreen().catch(() => {}); else video.webkitEnterFullscreen?.(); }, { icon: 'big', aria: 'Shared screen, full size' });
    const box = el('section', 'screen', video, img, el('div', 'row', text, sound, wide));
    box.setAttribute('aria-label', 'Shared screen');
    sound.hidden = true;
    win = { box, video, img, text, sound };
    place();
  }
  setText(win.text, label);
  win.video.hidden = !stream; win.img.hidden = !frame;
  if (frame) win.img.src = `data:image/jpeg;base64,${frame}`;
  if (stream && win.video.srcObject !== stream) {
    win.video.srcObject = stream;
    win.video.muted = local; // never echo your own sound
    win.video.play().catch(() => { win.video.muted = true; win.video.play().catch(() => {}); win.sound.hidden = local; });
  }
}
function hide() { win?.box.remove(); win = null; place(); }

// ---------- the button ----------
function draw() {
  const other = S.room?.sharerId && S.room.sharerId !== socket.id;
  const b = $('#shareBtn');
  setText(b, sharing() ? 'Stop sharing' : 'Share');
  b.disabled = !!other;
  setText($('#shareText'), other ? `${nameOf(S.room.sharerId)} is sharing right now.` : sharing() ? 'Everyone in the room can see your screen.' : 'Show a tab, a window or your whole screen, live.');
}
on('render', draw);
let placedFor = '';
on('render', () => { const t = S.room.media?.type; if (win && t !== placedFor) { placedFor = t; place(); } });
on('screen:open', () => showTab('play'));
$('#shareBtn').onclick = async () => {
  if (sharing()) return stop();
  if (!window.JamAndroid && !navigator.mediaDevices?.getDisplayMedia) {
    const apk = $('meta[name="jam-apk"]')?.content === '1' && /Android/i.test(navigator.userAgent);
    return confirmDialog({ title: 'This browser can’t share its screen', text: apk ? 'The JamRoom app for Android can: it shares your whole phone screen with the room.' : isIOS ? 'iPhone and iPad browsers don’t allow it. Use Chrome, Edge or Firefox on a computer. You can still watch what others share.' : isPhone ? 'Phone browsers don’t allow it. Share from a computer instead. You can still watch what others share.' : 'Use Chrome, Edge or Firefox over a secure (https) connection.', yes: apk ? 'Get the app' : 'OK', no: 'Close' }).then(ok => { if (ok && apk) location.href = '/jamroom.apk'; });
  }
  if (!warned && !(await confirmDialog({ title: 'Before you share', text: 'Everyone in this room will see what you share, live. Close anything private first, like messages and passwords. You can stop at any time.', yes: 'Choose what to share' }))) return;
  warned = true;
  if (window.JamAndroid) startAndroid(); else start();
};

async function start() {
  try { mine = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } }, audio: true }); } catch { mine = null; return; } // cancelled
  mine.getVideoTracks()[0].addEventListener('ended', stop);
  const r = await ask('screen:start', { mode: 'webrtc' });
  if (!r?.ok) { mine.getTracks().forEach(t => t.stop()); mine = null; toast(r?.error || 'Couldn’t start sharing.'); } else show('You’re sharing your screen', { stream: mine, local: true });
  draw();
}
async function startAndroid() {
  const ok = await new Promise(done => { window.__jamCaptureStarted = () => done(true); window.__jamCaptureFailed = () => done(false); try { window.JamAndroid.startScreenCapture(); } catch { done(false); } });
  if (!ok) return toast('Screen sharing was cancelled.');
  const r = await ask('screen:start', { mode: 'frames' });
  if (!r?.ok) { try { window.JamAndroid.stopScreenCapture(); } catch { /* already stopped */ } return toast(r?.error || 'Couldn’t start sharing.'); }
  android = true;
  draw();
  toast('Sharing your phone screen. Switch to any app; everyone sees it.', { ms: 5000 });
}
let shownAt = 0;
// Called by the Android app for every captured picture (base64 JPEG).
window.__jamFrame = b64 => { if (android) socket.volatile.emit('screen:frame', { d: b64 }); };
window.__jamCaptureEnded = () => { if (android) stop(); };
function stop() {
  if (!sharing()) return;
  if (android) { android = false; try { window.JamAndroid?.stopScreenCapture(); } catch { /* already stopped */ } }
  mine?.getTracks().forEach(t => t.stop());
  mine = null;
  viewers.forEach(pc => pc.close());
  viewers.clear();
  socket.emit('screen:stop');
  hide(); draw();
}

// ---------- watching ----------
function closeRecv() { recv?.close(); recv = null; recvFrom = null; if (!mine) hide(); }
function watch(id) { closeRecv(); recvFrom = id; send(id, { kind: 'request' }); }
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
    pc.ontrack = e => show(`${nameOf(from)} is sharing their screen`, { stream: e.streams[0] });
    pc.onicecandidate = e => e.candidate && send(from, { kind: 'ice', candidate: e.candidate });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState !== 'failed' || recv !== pc) return;
      toast(S.config.turn ? 'Lost the shared screen. Trying again…' : 'Your network blocked the shared screen. The site’s owner can add a TURN server to fix this.', { ms: 6500 });
      if (S.config.turn) setTimeout(() => recvFrom === from && watch(from), 1500);
    };
    await pc.setRemoteDescription(data.sdp);
    await pc.setLocalDescription(await pc.createAnswer());
    send(from, { kind: 'answer', sdp: pc.localDescription });
  } else if (data.kind === 'answer') await viewers.get(from)?.setRemoteDescription(data.sdp);
  else if (data.kind === 'ice') await (viewers.get(from) || (from === recvFrom ? recv : null))?.addIceCandidate(data.candidate).catch(() => {});
}
socket.on('rtc:signal', ({ from, data }) => { if (data && !data.ch) chain = chain.then(() => onSignal(from, data)).catch(e => console.info('screen', e.message)); });
socket.on('screen:frame', ({ d }) => {
  if (!S.room?.sharerId || S.room.sharerId === socket.id || performance.now() - shownAt < 50) return;
  shownAt = performance.now();
  show(`${nameOf(S.room.sharerId)} is sharing their phone screen`, { frame: d });
});
socket.on('screen:started', ({ sharerId, name, mode }) => {
  if (S.room) { S.room.sharerId = sharerId; S.room.shareMode = mode; emit('render'); }
  if (sharerId !== socket.id) { toast(`${name} is sharing their screen`); if (mode !== 'frames') watch(sharerId); }
});
socket.on('screen:stopped', ({ sharerId }) => {
  if (S.room?.sharerId === sharerId) { S.room.sharerId = null; S.room.shareMode = null; emit('render'); }
  if (recvFrom === sharerId) closeRecv(); else if (!mine) hide();
});
socket.on('user:left', ({ id }) => { viewers.get(id)?.close(); viewers.delete(id); });
const watchIfOn = () => { const r = S.room; if (r.sharerId && r.sharerId !== socket.id && r.shareMode !== 'frames') watch(r.sharerId); };
on('room:entered', watchIfOn);
// A new connection: announce our share again, or stop if someone else took over.
on('room:rejoined', () => { if (sharing()) ask('screen:start', { mode: android ? 'frames' : 'webrtc' }).then(r => { if (!r?.ok) stop(); }); else watchIfOn(); });
on('room:left', () => { stop(); closeRecv(); hide(); });

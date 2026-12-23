// A jam without internet: on a hotspot, in a train, up a mountain. The host's phone runs the room itself (the live
// server's own code, src/offline), and friends are brought in by scanning two codes: the host's, then theirs.
// From there on it's an ordinary room: queue, chat, loud mode, dance floor and all.
// Listens: offline:open, offline:add, room:left, app:ready
import './offline.css';
import { $, $$, dialogSetup, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { attachLine, fromLine, socket } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { needName } from '../me/index.js';
import { qr } from '../invite/index.js';

const dialog = dialogSetup($('#offlineDialog')), video = $('#offVideo');
let kit = null;                                    // src/offline, once it's loaded
let line = null, camera = null, stopScan = null, link = null;

/** Loads the extra code. The service worker keeps a copy, so this works in the middle of nowhere. */
async function load() {
  if (window.JamOffline) return window.JamOffline;
  await new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = $('meta[name="jam-offline"]').content;
    s.onload = ok;
    s.onerror = () => { s.remove(); no(new Error('This phone doesn’t have the offline part yet. Open Humtaal once with internet, then it’s ready for anywhere.')); };
    document.head.append(s);
  });
  return window.JamOffline;
}
function step(name, error = '') {
  $$('.off-step').forEach(s => { s.hidden = s.dataset.step !== name; });
  setText($('#offError'), error);
  if (name !== 'scan') { stopScan?.(); stopScan = null; }
}
/** The camera reads the codes. Allowing it also lets the browser use this phone's address on the hotspot. */
async function openCamera() {
  if (camera?.active) return true;
  try { camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } } }); } catch (e) {
    camera = null;
    step('intro', e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it for this page in your browser’s settings: the phones find each other by scanning codes.' : 'No camera here. The phones find each other by scanning codes.');
    return false;
  }
  video.srcObject = camera;
  video.play().catch(() => {});
  return true;
}
function closeCamera() { stopScan?.(); stopScan = null; camera?.getTracks().forEach(t => t.stop()); camera = null; video.srcObject = null; }
/** Shows the camera until it sees a code that `read` can use. */
function scan(text, read) {
  setText($('#offScanText'), text);
  step('scan');
  video.play().catch(() => {});
  return new Promise(done => { stopScan = kit.scan(video, code => { if (!code.startsWith('JAM1')) { setText($('#offError'), 'That’s not a Humtaal code for a jam without internet.'); return false; } done(read(code)); return true; }); });
}
function show(code, text, next) {
  $('#offQr').replaceChildren(qr(code, 'L'));
  setText($('#offShowText'), text);
  $('#offNext').hidden = !next;
  $('#offNext').onclick = next;
  step('show');
}
const me = () => ({ n: S.profile?.name || S.myName, f: S.myFace });

// ---------- the host's phone ----------
$('#offStart').onclick = () => needName('Friends will see this name.', async () => {
  emit('room:joining'); // inside the tap, so music can start later
  try { kit = await load(); } catch (e) { return step('intro', e.message); }
  if (S.roomCode) emit('room:leave');
  line = kit.hostLine(fromLine);
  attachLine(line);
  emit('room:create', { then: () => add() });
}, { guest: true });
/** Brings one more phone in: my code, then theirs. */
async function add() {
  if (!line?.host) return;
  setText($('#offlineTitle'), 'Add a phone');
  if (!dialog.open) dialog.showModal();
  setText($('#offWaitText'), 'One moment…');
  step('wait');
  if (!await openCamera()) return;
  link?.cancel();
  link = await kit.invite({ ...me(), c: S.roomCode });
  const mine = link;
  show(mine.code, 'On your friend’s phone: open Humtaal, choose “Jam without internet”, then “Join a friend’s”, and point it at this code.', async () => {
    const friend = await scan('Now point this phone at the code on your friend’s phone.', code => mine.accept(code));
    if (link !== mine) return;
    if (!friend) return step('show', 'That wasn’t the right code. Your friend’s phone should show one after scanning yours.');
    setText($('#offWaitText'), `Connecting to ${friend.n || 'your friend'}…`);
    step('wait');
    try {
      const ch = await Promise.race([mine.open, new Promise((_, no) => setTimeout(() => no(new Error('The phones can’t reach each other. Check that both are on the same hotspot or Wi-Fi.')), 12000))]);
      line.add(mine.pc, ch, () => {});
      link = null;
      closeCamera();
      dialog.close();
      toast(`${friend.n || 'Your friend'} is in`, { action: { label: 'Add another', run: add } });
    } catch (e) { mine.cancel(); link = null; closeCamera(); step('intro', e.message); setText($('#offlineTitle'), 'Jam without internet'); }
  });
}
on('offline:add', add);

// ---------- a friend's phone ----------
$('#offJoin').onclick = () => needName('Friends will see this name.', async () => {
  emit('room:joining');
  try { kit = await load(); } catch (e) { return step('intro', e.message); }
  if (!await openCamera()) return;
  const host = await scan('Point this phone at the code on your friend’s phone.', code => kit.answer(code, me()));
  if (!host) return step('intro', 'That code didn’t work. Ask your friend to make a new one.');
  link = host;
  show(host.code, `Now let ${host.note.n || 'your friend'} scan this one.`, null);
  try {
    const ch = await host.open, mine = await kit.guestLine(host.pc, ch, fromLine);
    if (link !== host) return mine.close();
    link = null;
    closeCamera();
    if (S.roomCode) emit('room:leave');
    line = mine;
    attachLine(line);
    dialog.close();
    emit('room:join', host.note.c);
  } catch (e) { host.cancel(); link = null; closeCamera(); step('intro', e.message); }
}, { guest: true });

// ---------- the end ----------
function hangUp() { if (!line) return; line = null; attachLine(null); }
on('room:left', hangUp);
socket.on('disconnect', why => { if (why !== 'offline jam over' || !S.roomCode || !line) return; line = null; attachLine(null); emit('offline:lost'); });
dialog.addEventListener('close', () => { link?.cancel(); link = null; closeCamera(); });

function open() { setText($('#offlineTitle'), 'Jam without internet'); step('intro'); dialog.showModal(); }
on('offline:open', open);
$('#offlineBtn').onclick = open;

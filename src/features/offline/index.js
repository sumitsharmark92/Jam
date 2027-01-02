// A jam without internet: on a hotspot, in a train, up a mountain. The host's phone runs the room itself (the live
// server's own code, src/offline), and friends are brought in by scanning two codes: the host's, then theirs.
// From there on it's an ordinary room: queue, chat, loud mode, dance floor and all.
// It takes three taps: "Jam without internet", "Start on this phone", "Now scan theirs". A friend needs two.
// Listens: offline:open, offline:add, room:left. Sends: offline:lost, room:joining, room:create, room:join, room:leave
import './offline.css';
import { $, $$, dialogSetup, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { attachLine, fromLine, socket } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { needName } from '../me/index.js';
import { qr } from '../invite/index.js';

const dialog = dialogSetup($('#offlineDialog')), video = el('video'); // (in the page only while the camera is on, see engine/video.js)
video.playsInline = video.muted = true;
let kit = null;                                    // src/offline, once it's loaded
let line = null, camera = null, stopScan = null, link = null;

/** Loads the extra code. The service worker keeps a copy, so this works in the middle of nowhere. */
async function load() {
  if (window.JamOffline) return window.JamOffline;
  await new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = $('meta[name="jam-offline"]').content;
    s.onload = ok;
    s.onerror = () => { s.remove(); no(new Error('This phone doesn’t have the offline part yet. Open OneMeet once with internet, then it’s ready for anywhere.')); };
    document.head.append(s);
  });
  return window.JamOffline;
}
const TITLE = 'Jam without internet';
/** One step at a time. Its title says what to do now. */
function step(name, { title = TITLE, error = '' } = {}) {
  $$('.off-step').forEach(s => { s.hidden = s.dataset.step !== name; });
  setText($('#offlineTitle'), title);
  setText($('#offError'), error);
  if (name !== 'scan') { stopScan?.(); stopScan = null; }
}
const wait = title => step('wait', { title });
/** It can't go on. Whoever already has a jam on this phone keeps it: the first page could only start another one. */
const stuck = error => (line?.host ? step('wait', { title: 'Add a phone', error }) : step('intro', { error }));
/** The camera reads the codes. Allowing it also lets the browser use this phone's address on the hotspot. */
async function openCamera() {
  if (camera?.active) return true;
  try { camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } } }); } catch (e) {
    camera = null;
    stuck(e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it for this page in your browser’s settings: the phones find each other by scanning codes.' : 'No camera here. The phones find each other by scanning codes.');
    return false;
  }
  $('#offCamera').append(video);
  video.srcObject = camera;
  video.play().catch(() => {});
  return true;
}
function closeCamera() { stopScan?.(); stopScan = null; camera?.getTracks().forEach(t => t.stop()); camera = null; video.srcObject = null; video.remove(); }
/** Shows the camera until it sees a code that `read` can use. */
function scan(read) {
  step('scan', { title: 'Scan your friend’s code' });
  video.play().catch(() => {});
  return new Promise(done => { stopScan = kit.scan(video, code => { if (!code.startsWith('JAM1')) { setText($('#offError'), 'That’s not a OneMeet code for a jam without internet.'); return false; } done(read(code)); return true; }); });
}
function show(code, { title, text, next = null, error = '' }) {
  $('#offQr').replaceChildren(qr(code, 'L'));
  setText($('#offShowText'), text);
  $('#offNext').hidden = !next;
  $('#offNext').onclick = next;
  step('show', { title, error });
}
const me = () => ({ n: S.profile?.name || S.myName, f: S.myFace });

// ---------- the host's phone ----------
$('#offStart').onclick = () => needName('Friends will see this name.', async () => {
  emit('room:joining'); // inside the tap, so music can start later
  try { kit = await load(); } catch (e) { return step('intro', { error: e.message }); }
  if (S.roomCode) emit('room:leave');
  line = kit.hostLine(fromLine);
  attachLine(line);
  emit('room:create', { then: () => add() });
}, { guest: true });
/** Brings one more phone in: my code, then theirs. `error`: why the last try didn't work (each try needs a new code). */
async function add(error = '') {
  if (!line?.host) return;
  if (!dialog.open) dialog.showModal();
  wait('One moment…');
  if (!await openCamera()) return;
  link?.cancel();
  link = await kit.invite({ ...me(), c: S.roomCode });
  const mine = link, page = { title: 'Let a friend scan this', text: 'On their phone: OneMeet, “Jam without internet”, “Scan a friend’s code”.', next };
  async function next() {
    const friend = await scan(code => mine.accept(code));
    if (link !== mine) return;
    if (!friend) return show(mine.code, { ...page, error: 'That wasn’t the right code. Their phone shows one after scanning yours.' });
    wait(`Connecting to ${friend.n || 'your friend'}…`);
    try {
      const ch = await Promise.race([mine.open, new Promise((_, no) => setTimeout(() => no(new Error()), 12000))]);
      line.add(mine.pc, ch, () => {});
      link = null;
      closeCamera();
      dialog.close();
      toast(`${friend.n || 'Your friend'} is in`, { action: { label: 'Add another', run: () => add() } });
    } catch { if (link === mine) add(`${friend.n ? `${friend.n}’s phone and this one` : 'The phones'} can’t reach each other. Put both on the same hotspot or Wi-Fi, then let them scan this new code.`); }
  }
  show(mine.code, { ...page, error });
}
on('offline:add', () => add());

// ---------- a friend's phone ----------
$('#offJoin').onclick = () => needName('Friends will see this name.', async () => {
  emit('room:joining');
  try { kit = await load(); } catch (e) { return step('intro', { error: e.message }); }
  if (!await openCamera()) return;
  const host = await scan(code => kit.answer(code, me()));
  if (!host) return step('intro', { error: 'That code didn’t work. Ask your friend to make a new one.' });
  link = host;
  const whose = `${host.note.n || 'your friend'}’s phone`;
  show(host.code, { title: `Hold this up to ${whose}`, text: 'Once it has read the code, you’re in.' });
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
  } catch { if (link !== host) return; host.cancel(); link = null; closeCamera(); step('intro', { error: `This phone can’t reach ${whose}. Put both on the same hotspot or Wi-Fi, then scan again.` }); }
}, { guest: true });

// ---------- the end ----------
function hangUp() { if (!line) return; line = null; attachLine(null); }
on('room:left', hangUp);
socket.on('disconnect', why => { if (why !== 'offline jam over' || !S.roomCode || !line) return; line = null; attachLine(null); emit('offline:lost'); });
dialog.addEventListener('close', () => { link?.cancel(); link = null; closeCamera(); });

on('offline:open', () => { step('intro'); dialog.showModal(); });

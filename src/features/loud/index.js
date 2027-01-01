// Loud mode: the phones lying around this room play as one big speaker, and the sound can walk around it.
// Each phone shows its number, so people know where to put it. One phone listens while the others chirp,
// and everyone shifts by a few milliseconds until they sound like one.
// Listens: render, loud:open, room:joining, room:entered, room:left, room:rejoined
import './loud.css';
import { $, $$, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, people } from '../../core/state.js';
import { ask, reply, socket } from '../../core/socket.js';
import { serverNow } from '../../core/clock.js';
import { loneLight } from '../../ui/capsules.js';
import { covers } from '../../ui/over.js';
import { toast } from '../../ui/toast.js';
import { changed } from '../../utils/changed.js';
import { nowPlaying, refreshLoud } from '../../engine/index.js';
import { adjustTrim, chirpAt, circleLevel, hearChirps, loud, loudPossible, openEar, startLoud, stopLoud } from '../../engine/loud.js';
import { trimsFrom } from '../../engine/chirp.js';
import { qr } from '../invite/index.js';

const view = $('#loudView');
let invited = new URLSearchParams(location.search).get('loud') === '1'; // opened from "Add a phone"
let tuning = null, result = '', offered = '', member = false; // member: this phone has been on the server's list

// ---------- in and out ----------
/** Call inside a tap: that's what lets the browser start the sound card. */
export async function joinLoud() {
  if (!S.roomCode || loud.on) return;
  if (!loudPossible()) return toast('This browser can’t do loud mode. Try a newer one.');
  if (!await startLoud()) return toast('Tap once more to turn on the sound.');
  const r = await ask('loud:join');
  if (!r?.ok) { stopLoud(); return reply(r); }
  result = '';
  refreshLoud();
  draw();
}
function leaveLoud({ tell = true } = {}) {
  if (!loud.on) return;
  stopLoud();
  tuning = null; member = false;
  offered = S.roomCode; // they know about it: no line that says it's going on
  if (tell) ask('loud:leave');
  refreshLoud();
  draw();
}
on('loud:open', () => { if (S.room?.loud || S.isCtl) joinLoud(); else toast('Ask the host to turn on loud mode.'); });
let tapped = null;
on('room:joining', () => { if (invited && loudPossible()) tapped = startLoud(); });
on('room:entered', async () => {
  if (!tapped) return;
  await tapped;
  tapped = null; invited = false;
  if (S.room?.loud) { loud.on = false; joinLoud(); } else stopLoud();
});
on('room:rejoined', () => { if (loud.on) ask('loud:join').then(r => { if (!r?.ok) leaveLoud({ tell: false }); }); });
on('room:left', () => { leaveLoud({ tell: false }); view.hidden = true; covers(view, false); });
$('#loudClose').onclick = () => leaveLoud();

// ---------- what this phone shows ----------
function note() {
  const m = nowPlaying(), n = loud.count;
  if (tuning) return tuning.listener === socket.id ? 'Listening. Keep quiet for a few seconds.' : 'Lining up. Keep quiet for a few seconds.';
  if (result) return result;
  if (n < 2) return 'Add the phones around you. Then put them around the room, screens on, volume up.';
  if (m?.type === 'youtube' || m?.live) return `${m.live ? 'Radio' : 'YouTube'} can’t be lined up this closely. Songs can.`;
  return loud.effect === 'circle' ? 'Put the phones in a ring, in the order of their numbers.' : loud.effect === 'sides' ? 'Odd numbers go on the left, even numbers on the right.' : 'Put this phone in the middle, then line them up.';
}
function draw() {
  const l = S.room?.loud, mine = l?.phones.findIndex(p => p.id === socket.id) ?? -1;
  if (member && loud.on && S.room && !l && socket.connected) return leaveLoud({ tell: false }); // the host switched it off
  if (loud.on && mine >= 0) member = true;
  view.hidden = !loud.on || mine < 0;
  covers(view, !view.hidden);
  document.body.classList.toggle('loud-on', !view.hidden);
  offer(l);
  if (!loud.on || mine < 0) return;
  Object.assign(loud, { effect: l.effect, place: mine, count: l.phones.length });
  setText($('#loudNumber'), String(mine + 1));
  setText($('#loudCount'), `of ${l.phones.length}`);
  setText($('#loudNote'), note());
  $('#loudTune').disabled = l.phones.length < 2 || !!tuning;
  $$('#loudEffect button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === l.effect)));
  if (!changed('loud-ring', [l.phones, tuning?.id])) return;
  $('#loudRing').style.setProperty('--n', l.phones.length);
  $('#loudRing').replaceChildren(...l.phones.map((p, i) => {
    const li = loneLight(p, p.id === socket.id, el('span', 'num', String(i + 1)));
    li.classList.toggle('me', p.id === socket.id);
    li.style.setProperty('--i', i);
    li.setAttribute('aria-label', `Phone ${i + 1}: ${p.name}`);
    return li;
  }));
}
/** Others in the room get one line about it, once. */
function offer(l) {
  if (!l || loud.on || !l.phones.length || offered === S.roomCode || people().length < 2) return;
  offered = S.roomCode;
  toast(`${l.phones[0].name} is making one big speaker out of the phones there.`, { action: { label: 'Use this phone', run: joinLoud }, ms: 12000 });
}
on('render', draw);
on('loud:moved', () => { if (loud.on && people().length > 1) toast('The sound of this phone moved to another speaker or earbuds. Line up the phones again.', { ms: 7000 }); });
on('engine:change', () => { if (loud.on) setText($('#loudNote'), note()); });

/** The sound passing by: the screen of the phone that has it lights up. */
function glow() {
  if (loud.on && !document.hidden) {
    const at = serverNow(), n = loud.count, turn = tuning && Math.floor((at - tuning.at) / tuning.slot);
    const level = i => (tuning ? (turn >= 0 && turn < tuning.passes * n && turn % n === i ? 1 : 0) : loud.effect === 'circle' ? circleLevel(at, i, n) : 0);
    view.style.setProperty('--level', level(loud.place).toFixed(2));
    [...$('#loudRing').children].forEach((li, i) => li.style.setProperty('--level', level(i).toFixed(2)));
  }
  if (loud.on) requestAnimationFrame(glow); else glowing = false;
}
let glowing = false;
on('render', () => { if (loud.on && !glowing) { glowing = true; glow(); } });

$('#loudEffect').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { result = ''; ask('loud:set', { effect: b.dataset.v }).then(reply); } });
$('#loudAdd').onclick = () => {
  const show = $('#loudQr').hidden;
  if (show) $('#loudQr').replaceChildren(qr(`${location.origin}/r/${S.roomCode}?loud=1`));
  $('#loudQr').hidden = !show;
  $('#loudMe').hidden = show;
  $('#loudAdd').setAttribute('aria-pressed', String(show));
};

// ---------- lining up ----------
let microphone = null;
$('#loudTune').onclick = async () => {
  result = '';
  try { microphone = await openEar(); } catch (e) {
    return toast(e.name === 'NotAllowedError' ? 'This phone needs its microphone to hear the others. Allow it in the browser’s site settings.' : 'No microphone here. Try it from another phone.', { ms: 6000 });
  }
  const r = await ask('loud:tune');
  if (!r?.ok) { microphone.getTracks().forEach(t => t.stop()); microphone = null; reply(r); }
};
let calm;
function endTuning() { tuning = null; loud.quiet = false; clearTimeout(calm); refreshLoud(); draw(); }
socket.on('loud:tune', async t => {
  if (!loud.on || !t.order.includes(socket.id)) return;
  tuning = t;
  loud.quiet = true; // only here, and only for a few seconds: friends elsewhere keep hearing the song
  refreshLoud(); draw();
  const all = t.passes * t.order.length;
  clearTimeout(calm);
  calm = setTimeout(endTuning, t.at - serverNow() + all * t.slot + 4500);
  for (let i = 0; i < all; i++) if (t.order[i % t.order.length] === socket.id) setTimeout(() => { if (tuning === t) chirpAt(t.at + i * t.slot); }, Math.max(0, t.at + i * t.slot - serverNow() - 450));
  if (t.listener !== socket.id || !microphone) return;
  const ears = microphone;
  microphone = null;
  const heard = await hearChirps(ears, t).catch(() => []), { trims, apart } = trimsFrom(heard, t.order);
  loud.heard = heard; // for the diagnostics and the tests
  ask('loud:trims', { id: t.id, trims, apart });
});
socket.on('loud:trim', ({ ms }) => { if (loud.on) adjustTrim(ms); });
socket.on('loud:tuned', ({ heard, order, apart }) => {
  if (!loud.on || !tuning) return;
  const lost = order.map((id, i) => (heard.includes(id) ? 0 : i + 1)).filter(Boolean), n = heard.length;
  result = n < 2 ? 'Couldn’t hear the phones. Turn their volume up, come closer and try again.'
    : `${lost.length ? `Couldn’t hear phone ${lost.join(' and ')}. Turn it up and try again. The others are` : `${n} phones`} lined up. They were ${apart < 1.5 ? 'already together' : `${Math.round(apart)} ms apart`}.`;
  endTuning();
});

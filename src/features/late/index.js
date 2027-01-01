// Within 150 ms of the room's clock a phone says nothing. Further off for a few seconds, one quiet line says so, and the setting
// that helps is already open under it: how late this phone's Bluetooth speaker is. The only device in a room isn't late for
// anybody, and says nothing. And after a lost connection, or when the live server has started again, "Caught up" stands on
// the line for half a second, as soon as the sound here is in step again.
// Listens: tick, room:rejoined, room:left
import './late.css';
import { $, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { isPlaying, listening, local, nowPlaying, setDelay, syncInfo } from '../../engine/index.js';
import { flash } from '../line/index.js';

const LATE = 150, LASTS = 3000, GOES = 2000, LOOKS = 8000; // ms: how far off, for how long, and how long the line stays afterwards
const box = $('#late'), slide = $('#lateDelay');
let since = 0, fine = 0, from = 0, touched = -1e9, closed = null, away = false;

const sign = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} ms`;
function draw() {
  const v = local.delay, low = Number(slide.min);
  slide.value = v;
  slide.style.setProperty('--fill', `${((v - low) / (Number(slide.max) - low)) * 100}%`);
  slide.setAttribute('aria-valuetext', v > 0 ? `${v} milliseconds` : v < 0 ? `${-v} milliseconds the other way` : 'On time');
  setText($('#lateText'), sign(v));
}
function show(yes) {
  if (!yes && box.contains(document.activeElement) && document.activeElement.matches(':focus-visible')) $('#playBtn').focus({ preventScroll: true });
  box.hidden = !yes;
  since = fine = 0;
  if (!yes) return;
  from = local.delay;
  slide.min = Math.min(0, from);
  draw();
}
slide.oninput = () => { touched = performance.now(); setDelay(Number(slide.value)); draw(); };
$('#lateClose').onclick = () => { closed = nowPlaying()?.id ?? null; show(false); };

on('tick', () => {
  const m = nowPlaying(), t = performance.now(), i = syncInfo(), here = !!m && !m.live && isPlaying() && listening() && !i.waiting;
  const by = i.drift + (box.hidden ? 0 : local.delay - from); // below zero it's late. What somebody has put right since then counts
  if (!here || Math.abs(by) < LATE) {
    since = 0;
    if (away && here) { away = false; flash('Caught up', 500); }
    if (box.hidden) return;
    fine ||= t;
    if (t - fine > GOES && t - touched > LOOKS) show(false);
    return;
  }
  fine = 0; since ||= t;
  if (box.hidden && S.room.users.length > 1 && t - since > LASTS && closed !== m.id) show(true);
  if (!box.hidden) setText($('#lateSay'), by < 0 ? 'This phone is late' : 'This phone is early');
});
on('room:rejoined', () => { away = true; });
on('room:left', () => { away = false; closed = null; show(false); });

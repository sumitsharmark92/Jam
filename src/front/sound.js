// Twelve seconds of the room, for somebody who taps the speaker in the corner. Never by itself.
// The music is four bars that go round (made for OneMeet, at 92 beats a minute). It comes in wherever the room is at that moment,
// so what's heard lands on the beat that's seen. While it plays, `heard()` knows what is really leaving the speaker.
import { BAR, at } from './clock.js';
import { $ } from './dom.js';

const ROUND = (4 * BAR) / 1000, LEAD = 0.07474, LASTS = 12; // in seconds
const key = $('#f-hear'), sorry = $('.f-sorry'), WORDS = { on: 'Stop the sound', off: 'Hear 12 seconds of the room' };
let ctx = null, tune = null, playing = null, asked = 0;

/** How far the sound card's clock is ahead of the page's, for what leaves the speaker right now. In milliseconds. */
function ahead() {
  const p = performance.now(), c = ctx.currentTime * 1000, s = ctx.getOutputTimestamp?.();
  const told = s?.performanceTime > 0 && s.contextTime > 0 && Math.abs(s.performanceTime - p) < 1000 && Math.abs(s.contextTime * 1000 - c) < 1000; // some browsers answer with zeros or nonsense
  return told ? s.contextTime * 1000 - s.performanceTime : c - p - (ctx.outputLatency || ctx.baseLatency || 0) * 1000;
}
/** The time of day of what's heard at this moment, or null when nothing is. */
export function heard() {
  if (!playing) return null;
  playing.ahead += (ahead() - playing.ahead) * 0.12; // (a sound card tells its time in small jumps)
  const since = performance.now() + playing.ahead - playing.from * 1000;
  return since > 0 ? playing.at + since : null;
}

async function load() {
  const file = await fetch('/stage/room.mp3');
  if (!file.ok) throw new Error('no sound');
  const buffer = await ctx.decodeAudioData(await file.arrayBuffer()), x = buffer.getChannelData(0);
  // Every browser puts a different bit of silence before an MP3. So there's a click in it, a known time before the first beat.
  let click = 0;
  for (let i = Math.round(buffer.sampleRate * 0.09); i > 0; i--) if (Math.abs(x[i]) > Math.abs(x[click])) click = i;
  return { buffer, start: click / buffer.sampleRate + LEAD };
}

function show(on) {
  key.setAttribute('aria-pressed', String(on));
  key.setAttribute('aria-label', on ? WORDS.on : WORDS.off);
}
export function stop(fade = 0.12) {
  asked++;
  show(false);
  const p = playing;
  playing = null;
  if (!p) return;
  const end = ctx.currentTime + fade;
  p.level.gain.cancelScheduledValues(ctx.currentTime);
  p.level.gain.setTargetAtTime(0, ctx.currentTime, fade / 4);
  p.source.stop(end);
}
async function start() {
  const turn = ++asked;
  show(true);
  sorry.textContent = '';
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // an iPhone with its ring switch on silent plays it too: they asked for it
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    await Promise.all([ctx.resume(), tune ||= load().catch(e => { tune = null; throw e; })]); // (resume belongs to the tap, before any waiting)
    const { buffer, start: first } = await tune;
    if (turn !== asked) return;
    const from = ctx.currentTime + 0.08, off = ahead(), place = at(from * 1000 - off); // when that second is heard, and so where the room is then
    const source = new AudioBufferSourceNode(ctx, { buffer, loop: true, loopStart: first, loopEnd: first + ROUND }), level = new GainNode(ctx, { gain: 0 });
    source.connect(level).connect(ctx.destination);
    level.gain.setValueAtTime(0, from);
    level.gain.linearRampToValueAtTime(1, from + 0.05);
    level.gain.setValueAtTime(1, from + LASTS - 0.9);
    level.gain.linearRampToValueAtTime(0, from + LASTS);
    source.start(from, first + ((place / 1000) % ROUND));
    source.stop(from + LASTS);
    source.onended = () => { if (playing?.source === source) { playing = null; show(false); } };
    playing = { source, level, from, at: place, ahead: off };
  } catch {
    if (turn !== asked) return;
    show(false);
    sorry.textContent = 'No sound just now. Tap to try again.';
  }
}
key.addEventListener('click', () => (key.getAttribute('aria-pressed') === 'true' ? stop() : start()));
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

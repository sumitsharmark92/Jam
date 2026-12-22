// Steady timing for the player. Browsers slow page timers down to once a second (or worse) when the
// screen is locked; timers in a small worker keep their pace, so songs change on time in a pocket.
const code = `
let every;
const once = new Map();
onmessage = ({ data }) => {
  if (data.every) { clearInterval(every); every = setInterval(() => postMessage('tick'), data.every); }
  if (data.at) { clearTimeout(once.get(data.at)); once.set(data.at, setTimeout(() => postMessage(data.at), data.ms)); }
};`;
const listeners = new Map();
let worker = null;
try {
  worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  worker.onmessage = ({ data }) => listeners.get(data)?.();
  worker.onerror = () => { worker = null; };
} catch { worker = null; }

/** Calls fn about every `ms`, locked screen or not. The beat is 250 ms; pace() makes it quicker for a while. */
export function every(ms, fn) {
  let last = 0;
  ticks.push(now => { if (now - last < ms * 0.7) return; last = now; fn(); });
}
const ticks = [], beat = () => { const now = performance.now(); for (const f of ticks) f(now); };
let speed = 0, backup;
export function pace(ms = 250) {
  if (ms === speed) return;
  speed = ms;
  worker?.postMessage({ every: ms });
  clearInterval(backup);
  backup = setInterval(() => { if (!worker) beat(); }, ms);
}
listeners.set('tick', beat);
pace();
/** Calls fn once after `ms`. A new call with the same name replaces the old one. */
const timers = new Map();
export function wakeIn(name, ms, fn) {
  if (worker) { listeners.set(name, fn); worker.postMessage({ at: name, ms: Math.max(0, ms) }); return; }
  clearTimeout(timers.get(name));
  timers.set(name, setTimeout(fn, Math.max(0, ms)));
}

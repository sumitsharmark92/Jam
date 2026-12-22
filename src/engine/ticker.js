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

/** Calls fn about every `ms`, locked screen or not. */
export function onTick(ms, fn) {
  listeners.set('tick', fn);
  if (worker) worker.postMessage({ every: ms });
  setInterval(() => { if (!worker) fn(); }, ms);
}
/** Calls fn once after `ms`. A new call with the same name replaces the old one. */
const timers = new Map();
export function wakeIn(name, ms, fn) {
  if (worker) { listeners.set(name, fn); worker.postMessage({ at: name, ms: Math.max(0, ms) }); return; }
  clearTimeout(timers.get(name));
  timers.set(name, setTimeout(fn, Math.max(0, ms)));
}

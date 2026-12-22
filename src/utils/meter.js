// How loud a voice is right now: for the ring around a face, and for turning the music down while someone talks.
let ctx = null;
/** Call inside a tap, so the browser lets it run. */
export function wakeMeters() {
  try { ctx = ctx || new AudioContext(); if (ctx.state === 'suspended') ctx.resume().catch(() => {}); } catch { /* no meters here */ }
}
export function meter(stream) {
  try {
    wakeMeters();
    const from = ctx.createMediaStreamSource(stream), look = ctx.createAnalyser(), buf = new Float32Array(512);
    look.fftSize = 512;
    from.connect(look);
    return { level() { look.getFloatTimeDomainData(buf); let sum = 0; for (const v of buf) sum += v * v; return Math.sqrt(sum / buf.length); }, stop() { from.disconnect(); } };
  } catch { return { level: () => 0, stop() {} }; }
}

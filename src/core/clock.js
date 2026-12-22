// Clock sync: learns how far this device's clock is from the server's, so everyone agrees on "now".
import { socket } from './socket.js';
import { S } from './state.js';
import { positionAt } from '../../shared/timeline.js';

let offset = 0, rtt = null, samples = [];
export const serverNow = () => Date.now() + offset;
export const clockInfo = () => ({ offset: Math.round(offset), rtt });
export const synced = () => rtt !== null;

const ping = () => new Promise(done => {
  const t0 = Date.now(), p0 = performance.now();
  socket.timeout(4000).emit('time:ping', (err, server) => {
    if (err) return done(null);
    const trip = performance.now() - p0;
    done({ rtt: trip, off: server - (t0 + trip / 2), at: Date.now() });
  });
});
let running = null;
export function syncClock(times = 6) {
  running = running || (async () => {
    for (let i = 0; i < times && socket.connected; i++) { const s = await ping(); if (s) samples.push(s); }
    // Keep the last few minutes; the fastest round trip is the most accurate one.
    samples = samples.filter(s => Date.now() - s.at < 5 * 60000).slice(-40);
    const best = [...samples].sort((a, b) => a.rtt - b.rtt).slice(0, 3);
    if (best.length) { offset = best.reduce((n, s) => n + s.off, 0) / best.length; rtt = Math.round(best[0].rtt); }
  })().finally(() => { running = null; });
  return running;
}
export const forgetClock = () => { samples = []; };
setInterval(() => socket.connected && S.roomCode && syncClock(3), 30000);

/** Where the room is in the song right now, by the room's clock. */
export const roomPosition = () => (S.room?.media ? positionAt(S.room, serverNow()) : 0);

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
    // Keep the last few minutes. The faster a round trip was, the less it can be wrong, so it counts for much more.
    samples = samples.filter(s => Date.now() - s.at < 5 * 60000).slice(-40);
    if (!samples.length) return;
    const best = Math.min(...samples.map(s => s.rtt)), weight = s => 1 / (0.5 + s.rtt - best) ** 2;
    offset = samples.reduce((n, s) => n + s.off * weight(s), 0) / samples.reduce((n, s) => n + weight(s), 0);
    rtt = Math.round(best);
  })().finally(() => { running = null; });
  return running;
}
export const forgetClock = () => { samples = []; };
setInterval(() => socket.connected && S.roomCode && syncClock(3), 30000);

/** Where the room is in the song right now, by the room's clock. */
export const roomPosition = () => (S.room?.media ? positionAt(S.room, serverNow()) : 0);

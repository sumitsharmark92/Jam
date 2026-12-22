// The dance floor: where everyone stands, and the moves they make. It's all for the moment, so nothing is saved.
import { bucket } from '../limits.js';
import { net } from './model.js';

const MOVES = ['jump', 'spin', 'wave', 'clap', 'arms'];
const place = v => Math.max(0, Math.min(100, Math.round(Number(v) * 10) / 10));

export function register(on, socket, { room, me, ack }) {
  const wait = bucket(10, 3);
  socket.on('floor:open', (p, cb) => { const r = room(); ack(cb)({ ok: !!r, places: r ? Object.fromEntries(r.places) : {} }); });
  socket.on('floor:go', (p = {}) => {
    const r = room(), user = me(), x = place(p?.x), y = place(p?.y);
    if (!r || !user || !Number.isFinite(x + y) || wait()) return;
    r.places.delete(user.pid);
    r.places.set(user.pid, { x, y });
    if (r.places.size > 300) r.places.delete(r.places.keys().next().value);
    net.io.to(r.code).emit('floor', { pid: user.pid, x, y });
  });
  socket.on('floor:move', (p = {}) => {
    const r = room(), user = me();
    if (!r || !user || !MOVES.includes(p?.move) || wait()) return;
    net.io.to(r.code).emit('floor', { pid: user.pid, move: p.move });
  });
}

// The live connections themselves, before anybody looks at what's said on them: how much one may send, and how much may pile up
// for one that doesn't read what it's sent. Nobody genuine gets near either, so whoever does is cut off.
import { bucket } from './limits.js';
import { count } from './log.js';
import { connected, visitor } from './visitors.js';

const BURST = 12e6, PER_SECOND = 4e6; // bytes in. The most that comes from anybody genuine is a song passed on through the server: 3 MB a second
const WAITING = 4e6;                  // bytes out that may wait for one phone. A whole room is a tenth of a MB
const LOOK_MS = 5000;

const lines = new Set();
const size = data => (typeof data === 'string' ? data.length : data?.byteLength || 0);
const waiting = line => (line.transport?.socket?.bufferedAmount || 0) + line.writeBuffer.reduce((n, packet) => n + size(packet.data), 0);
/** At once and without a goodbye: that would only wait behind everything else. */
function cut(line, why) {
  count('lines_cut', 1, { why });
  const ws = line.transport?.socket;
  if (ws?.terminate) ws.terminate(); else line.close(true);
}
/** Looks after every connection of this server (`engine` is what's underneath Socket.IO). */
export function lookAfter(engine) {
  engine.on('connection', line => {
    const gone = connected(visitor(line.request)), wait = bucket(BURST, PER_SECOND);
    lines.add(line);
    line.once('close', () => { lines.delete(line); gone(); });
    line.on('packet', packet => { if (wait(size(packet.data))) cut(line, 'flood'); });
  });
  setInterval(() => { for (const line of lines) if (waiting(line) > WAITING) cut(line, 'unread'); }, LOOK_MS).unref();
}

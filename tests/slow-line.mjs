// A line as long as the real one. On one computer every answer comes at once, which hides mistakes that only show
// when it takes a moment. This passes everything on to a server, each way as late as you say.
import net from 'node:net';

export async function slowLine(from, to, ms) {
  const open = new Set();
  const late = (a, b) => { a.on('data', d => setTimeout(() => b.writable && b.write(d), ms)); a.on('end', () => setTimeout(() => b.end(), ms)); a.on('error', () => b.destroy()); };
  const line = net.createServer(near => {
    const far = net.connect(to, '127.0.0.1');
    for (const s of [near, far]) { open.add(s); s.setNoDelay(true); s.on('close', () => { open.delete(s); setTimeout(() => { near.destroy(); far.destroy(); }, ms); }); }
    late(near, far); late(far, near);
  });
  await new Promise(r => line.listen(from, r));
  return { close() { line.close(); for (const s of open) s.destroy(); } };
}

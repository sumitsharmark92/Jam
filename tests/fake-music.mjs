// A stand-in for the internet's music, for tests: 12 short generated tones, an endless "radio" stream and covers.
//   node tests/fake-music.mjs 4010      then start OneMeet with JAM_FAKE_MUSIC=http://localhost:4010
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';

export const DURATIONS = [24, 22, 26, 20, 28, 21, 25, 23, 24, 26.4, 22, 26]; // the catalogue says 27 for the tenth: real ones round, too
const RATE = 11025;
const header = bytes => {
  const b = Buffer.alloc(44);
  b.write('RIFF', 0); b.writeUInt32LE(Math.min(0xffffffff, 36 + bytes), 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
  b.write('data', 36); b.writeUInt32LE(bytes, 40);
  return b;
};
/** A soft tone that pulses twice a second, one pitch per song. */
const samples = (n, hz, from = 0) => Buffer.from(Uint8Array.from({ length: n }, (_, i) => {
  const t = (from + i) / RATE;
  return 128 + 40 * Math.sin(2 * Math.PI * hz * t) * (0.55 + 0.45 * Math.cos(2 * Math.PI * 2 * t));
}));
const songs = new Map();
const song = i => {
  if (!songs.has(i)) { const n = DURATIONS[i] * RATE; songs.set(i, Buffer.concat([header(n), samples(n, 220 * 2 ** (i / 12))])); }
  return songs.get(i);
};
const RADIO = readFileSync(new URL('./fixtures/radio.mp3', import.meta.url)); // 16 seconds at 32 kbit/s, looped
const escape = s => s.replace(/[^#\w]/g, '');

export function startFakeMusic(port = 4010) {
  const hits = { songs: 0, radio: 0 };
  const me = { url: `http://localhost:${port}`, hits, slow: 0, close: () => { server.closeAllConnections(); server.close(); } }; // slow: ms before a song answers
  const answer = (req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range');
    if (url.pathname === '/iframe_api') { // YouTube's player, for the Android app's window (tests/android). Old phones don't know the newest JavaScript.
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(transformSync(readFileSync(new URL('./browser/fake-youtube.js', import.meta.url), 'utf8'), { target: 'chrome58' }).code);
    }
    const tone = url.pathname.match(/^\/tone-(\d+)\.mp3$/);
    if (tone && DURATIONS[tone[1]]) {
      hits.songs++;
      const buf = song(Number(tone[1]));
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Accept-Ranges', 'bytes');
      const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
      if (m) {
        const a = Number(m[1]), b = Math.min(buf.length - 1, m[2] ? Number(m[2]) : buf.length - 1);
        if (a >= buf.length) { res.writeHead(416); return res.end(); }
        res.writeHead(206, { 'Content-Range': `bytes ${a}-${b}/${buf.length}`, 'Content-Length': b - a + 1 });
        return res.end(buf.subarray(a, b + 1));
      }
      res.writeHead(200, { 'Content-Length': buf.length });
      return res.end(buf);
    }
    if (url.pathname === '/radio.mp3') {
      hits.radio++;
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      let at = 0;
      const send = s => { let n = Math.round(4000 * s); while (n > 0) { const part = RADIO.subarray(at, at + n); res.write(part); at = (at + part.length) % RADIO.length; n -= part.length; } };
      send(4);
      const timer = setInterval(() => send(0.5), 500);
      return req.on('close', () => clearInterval(timer));
    }
    const cover = url.pathname.match(/^\/cover-(\d+)\.svg$/);
    if (cover) {
      const own = process.env.JAM_COVERS && `${process.env.JAM_COVERS}/${cover[1]}.webp`; // real pictures, for screenshots
      if (own && existsSync(own)) { res.setHeader('Content-Type', 'image/webp'); return res.end(readFileSync(own)); }
      const c = escape(url.searchParams.get('c') || '#888');
      const i = Number(cover[1]);
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=3600' });
      return res.end(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 480" width="480" height="480"><rect width="480" height="480" fill="${c}"/>${Array.from({ length: 5 }, (_, k) => `<circle cx="${80 + ((i * 97 + k * 71) % 320)}" cy="${90 + ((i * 53 + k * 113) % 300)}" r="${40 + ((i * 31 + k * 37) % 120)}" fill="${k % 2 ? '#fff' : '#000'}" opacity="${0.08 + k * 0.05}"/>`).join('')}<path d="M0 ${300 + i * 9} Q 240 ${180 + i * 14} 480 ${330 - i * 7} V480 H0Z" fill="#000" opacity=".28"/></svg>`);
    }
    if (url.pathname === '/hits') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(hits)); }
    res.writeHead(404); res.end();
  };
  const server = http.createServer((req, res) => (me.slow && req.url.startsWith('/tone') ? setTimeout(answer, me.slow, req, res) : answer(req, res)));
  return new Promise(ok => server.listen(port, () => ok(me)));
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) startFakeMusic(Number(process.argv[2]) || 4010).then(s => console.log(`Fake music on ${s.url}`));

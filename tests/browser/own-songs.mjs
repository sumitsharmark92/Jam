// Songs the way people have them on their phones: MP3 files with a title, an artist and a cover inside. (The sound is silence.)
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
/** A picture with as much going on as a real cover, different for every number. */
function png(n, px = 300) {
  let x = (n + 1) * 2654435761 % 2 ** 32 | 1;
  const some = m => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) % m; };
  const spots = Array.from({ length: 60 }, () => ({ x: some(px), y: some(px), r: 8 + some(60), c: [some(256), some(256), some(256)] })), rows = Buffer.alloc((px * 3 + 1) * px);
  for (let y = 0, i = 0; y < px; y++) {
    i++; // no filter
    for (let col = 0; col < px; col++) {
      const s = spots.findLast(p => (p.x - col) ** 2 + (p.y - y) ** 2 < p.r ** 2) || spots[0], light = some(70) - 35;
      for (const c of s.c) rows[i++] = Math.max(0, Math.min(255, c + light));
    }
  }
  const part = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([u32(data.length), body, u32(crc32(body))]); };
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', Buffer.concat([u32(px), u32(px), Buffer.from([8, 2, 0, 0, 0])])), part('IDAT', deflateSync(rows, { level: 1 })), part('IEND', Buffer.alloc(0))]);
}
export function mp3({ title, artist, seconds = 30, cover = null }) {
  const frame = (id, data) => Buffer.concat([Buffer.from(id), u32(data.length), Buffer.alloc(2), data]), text = s => Buffer.concat([Buffer.from([3]), Buffer.from(s)]);
  const tags = Buffer.concat([frame('TIT2', text(title)), frame('TPE1', text(artist)), ...(cover ? [frame('APIC', Buffer.concat([Buffer.from('\0image/png\0\x03\0', 'latin1'), cover]))] : [])]);
  const size = Buffer.from([21, 14, 7, 0].map(s => (tags.length >> s) & 127));
  const silence = Buffer.alloc(104); // one frame of MPEG-1 Layer III, 32 kbit/s, 44.1 kHz: 26 ms
  silence.set([0xff, 0xfb, 0x10, 0x00]);
  return Buffer.concat([Buffer.from('ID3\x03\0\0', 'latin1'), size, tags, ...Array(Math.round(seconds / 0.026122)).fill(silence)]);
}
/** Writes `n` songs to files and returns where they are. */
export function ownSongs(n, name = 'Terrace') {
  return Array.from({ length: n }, (_, i) => {
    const file = path.join(tmpdir(), `${name} ${i + 1}.mp3`);
    writeFileSync(file, mp3({ title: `${name} ${i + 1}`, artist: `Artist ${i % 9}`, seconds: 60 + i, cover: png(i) }));
    return file;
  });
}

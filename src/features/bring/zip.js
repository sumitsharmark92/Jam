// Opens a .zip in the browser, without a library: Spotify sends its "Download your data" file as one.
// Only reads what's asked for; the browser's own inflater does the work (Chrome 103, Safari 16.4, Firefox 113).
const u16 = (d, at) => d.getUint16(at, true), u32 = (d, at) => d.getUint32(at, true);
const MOST = 60 * 1024 * 1024; // one unpacked file. More than this is no playlist

/** The files whose name `wanted` says yes to: [{ name, text }]. */
export async function unzip(blob, wanted) {
  // The list of contents is at the end, after up to 64 KB of remarks.
  const tailAt = Math.max(0, blob.size - 65557), tail = new DataView(await blob.slice(tailAt).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && u32(tail, end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('That zip file can’t be opened. Try downloading it again.');
  const size = u32(tail, end + 12), start = u32(tail, end + 16);
  const list = new DataView(await blob.slice(start, start + size).arrayBuffer()), out = [];
  for (let at = 0; at + 46 <= list.byteLength && u32(list, at) === 0x02014b50;) {
    const how = u16(list, at + 10), packed = u32(list, at + 20), full = u32(list, at + 24), n = u16(list, at + 28), where = u32(list, at + 42);
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, list.byteOffset + at + 46, n));
    at += 46 + n + u16(list, at + 30) + u16(list, at + 32);
    if (!wanted(name) || full > MOST) continue;
    const head = new DataView(await blob.slice(where, where + 30).arrayBuffer());
    if (head.byteLength < 30 || u32(head, 0) !== 0x04034b50) continue;
    const from = where + 30 + u16(head, 26) + u16(head, 28), part = blob.slice(from, from + packed);
    if (how !== 0 && how !== 8) continue;
    if (how === 8 && !window.DecompressionStream) throw new Error('This browser can’t open zip files. Unzip it first, then pick the files whose names start with Playlist.');
    const text = await (how === 0 ? part.text() : new Response(part.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text());
    out.push({ name, text });
  }
  return out;
}

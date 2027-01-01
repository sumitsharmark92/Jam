// Two phones on the same hotspot, introduced by QR codes instead of a server (WebRTC data channel).
// A connection description is long and mostly boilerplate, so only the parts that matter go into the code.
const b64 = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const PREFIX = 'JAM1'; // so any other QR code is recognised as not ours

/** What matters in a description: how to log in, whom to trust, and where to find this phone. */
export function pack(sdp, note = {}) {
  const get = re => (re.exec(sdp) || [])[1] || '';
  const ufrag = get(/a=ice-ufrag:(\S+)/), pwd = get(/a=ice-pwd:(\S+)/), print = get(/a=fingerprint:sha-256 (\S+)/i).split(':').map(x => parseInt(x, 16));
  const at = [...sdp.matchAll(/a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gi)].map(m => ({ ip: m[1], port: Number(m[2]) }));
  const v4 = at.filter(a => /^\d+\.\d+\.\d+\.\d+$/.test(a.ip)), named = at.filter(a => /^[0-9a-f-]{36}\.local$/i.test(a.ip)), v6 = at.filter(a => a.ip.includes(':'));
  const out = [ufrag.length, ...new TextEncoder().encode(ufrag), pwd.length, ...new TextEncoder().encode(pwd), ...print], list = [...v4, ...named, ...v6].slice(0, 5);
  out.push(list.length);
  for (const { ip, port } of list) {
    if (/^\d/.test(ip) && ip.split('.').length === 4 && !ip.endsWith('.local')) out.push(4, ...ip.split('.').map(Number));
    else if (ip.endsWith('.local')) out.push(1, ...ip.slice(0, 36).replace(/-/g, '').match(/../g).map(h => parseInt(h, 16)));
    else { const t = new TextEncoder().encode(ip); out.push(6, t.length, ...t); }
    out.push(port >> 8, port & 255);
  }
  return `${PREFIX}${b64(new Uint8Array([...out, ...new TextEncoder().encode(JSON.stringify(note))]))}`;
}
/** The full description again, plus the note. null when it isn't one of our codes. */
export function unpack(code, type) {
  if (!String(code).startsWith(PREFIX)) return null;
  try {
    const b = unb64(code.slice(PREFIX.length)), text = (n) => { const t = new TextDecoder().decode(b.subarray(i, i + n)); i += n; return t; };
    let i = 0;
    const ufrag = text(b[i++]), pwd = text(b[i++]), print = [...b.subarray(i, i += 32)].map(x => x.toString(16).padStart(2, '0').toUpperCase()).join(':'), list = [];
    for (let n = b[i++]; n > 0; n--) {
      const kind = b[i++];
      let ip;
      if (kind === 4) ip = [...b.subarray(i, i += 4)].join('.');
      else if (kind === 1) { const h = [...b.subarray(i, i += 16)].map(x => x.toString(16).padStart(2, '0')).join(''); ip = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`; } else ip = text(b[i++]);
      list.push([ip, b[i++] * 256 + b[i++]]);
    }
    if (pwd.length < 22 || print.length !== 95) return null;
    const note = JSON.parse(new TextDecoder().decode(b.subarray(i)) || '{}');
    const sdp = ['v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
      ...list.map(([ip, port], k) => `a=candidate:${k + 1} 1 udp ${2113937151 - k} ${ip} ${port} typ host`), 'a=end-of-candidates',
      `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${print}`, `a=setup:${type === 'offer' ? 'actpass' : 'active'}`, 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144', ''].join('\r\n');
    return { sdp, type, note, ways: list.length };
  } catch { return null; }
}
const gathered = pc => new Promise(done => {
  if (pc.iceGatheringState === 'complete') return done();
  const end = setTimeout(done, 2500);
  pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(end); done(); } });
});
const opening = (pc, ch) => new Promise((ok, no) => {
  if (ch.readyState === 'open') return ok(ch);
  ch.addEventListener('open', () => ok(ch), { once: true });
  pc.addEventListener('connectionstatechange', () => { if (['failed', 'closed'].includes(pc.connectionState)) no(new Error('The phones can’t reach each other.')); });
});
const start = () => new RTCPeerConnection({ iceServers: [] });

// The host's code names the room (`note.c`), a friend's doesn't: so neither phone takes the wrong one for what it waits for.
/** The host's side: a code to show, and what to do with the one that comes back. */
export async function invite(note) {
  const pc = start(), ch = pc.createDataChannel('jam', { ordered: true });
  ch.binaryType = 'arraybuffer';
  const open = opening(pc, ch);
  open.catch(() => {});
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  return {
    code: pack(pc.localDescription.sdp, note), pc, open,
    async accept(code) { const a = unpack(code, 'answer'); if (!a || a.note.c) return null; await pc.setRemoteDescription({ type: 'answer', sdp: a.sdp }); return a.note; },
    cancel() { pc.close(); },
  };
}
/** The friend's side: from the host's code to one of their own. */
export async function answer(code, note) {
  const o = unpack(code, 'offer');
  if (!o?.note.c) return null;
  const pc = start(), channel = new Promise(done => { pc.ondatachannel = e => { e.channel.binaryType = 'arraybuffer'; done(e.channel); }; });
  const open = Promise.race([channel.then(ch => opening(pc, ch)), new Promise((_, no) => { pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'failed') no(new Error('The phones can’t reach each other.')); }); })]);
  open.catch(() => {});
  await pc.setRemoteDescription({ type: 'offer', sdp: o.sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
  return { code: pack(pc.localDescription.sdp, note), note: o.note, pc, open, cancel() { pc.close(); } };
}

// ---------- messages over the channel: JSON, with at most one piece of a file attached ----------
export function wrap(msg) {
  const at = msg.a?.findIndex?.(x => x?.data instanceof ArrayBuffer || ArrayBuffer.isView(x?.data)) ?? -1;
  if (at < 0) return JSON.stringify(msg);
  const { data, ...rest } = msg.a[at], raw = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const head = new TextEncoder().encode(JSON.stringify({ ...msg, a: msg.a.map((x, i) => (i === at ? rest : x)), at })), out = new Uint8Array(4 + head.length + raw.length);
  new DataView(out.buffer).setUint32(0, head.length);
  out.set(head, 4); out.set(raw, 4 + head.length);
  return out.buffer;
}
export function unwrap(x) {
  if (typeof x === 'string') return JSON.parse(x);
  const n = new DataView(x).getUint32(0), msg = JSON.parse(new TextDecoder().decode(new Uint8Array(x, 4, n)));
  msg.a[msg.at].data = x.slice(4 + n);
  return msg;
}
// A channel takes 256 KB in one go (see max-message-size above) and drops the rest without a word. So long messages travel in
// pieces: + means there's more to come, = that this was the last.
const PIECE = 60000, MOST = 8e6;
export function post(ch, msg) {
  if (ch.readyState !== 'open') return;
  try {
    const x = wrap(msg);
    if (typeof x !== 'string' || x.length <= PIECE) return void ch.send(x);
    for (let i = 0, end; i < x.length; i = end) {
      end = Math.min(x.length, i + PIECE);
      if (end < x.length && /[\ud800-\udbff]/.test(x[end - 1])) end--; // never through the middle of an emoji
      ch.send((end < x.length ? '+' : '=') + x.slice(i, end));
    }
  } catch { /* it's closing */ }
}
/** For the other end: takes what arrives, and returns each message once it's complete (null until then). */
export function reader() {
  let so = '';
  return x => {
    if (typeof x !== 'string' || (x[0] !== '+' && x[0] !== '=')) return unwrap(x);
    so += x.slice(1);
    if (so.length > MOST) so = '';
    if (x[0] === '+') return null;
    const all = so;
    so = '';
    return unwrap(all);
  };
}

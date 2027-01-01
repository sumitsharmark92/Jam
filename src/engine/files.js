// Songs from people's own devices. A file never goes to a server: it travels straight from the person
// who added it to each friend's browser (WebRTC). Everyone who has it can pass it on, so a big room
// doesn't depend on one phone. If two networks can't connect, small pieces go through the server unsaved.
import { S } from '../core/state.js';
import { socket, ask } from '../core/socket.js';
import { emit, on } from '../core/bus.js';
import { readTags, songId, makeCover, lengthOf } from './file-info.js';

const CHUNK = 16 * 1024;           // safe message size for every browser's data channel
const RELAY = 48 * 1024;
const files = new Map();           // id -> { blob, url, mine }
const loading = new Map();         // id -> { promise, got, size }

export const getFile = id => files.get(id) || null;
export const fileProgress = id => { const l = loading.get(id); return l ? Math.min(1, l.got / (l.size || 1)) : files.has(id) ? 1 : 0; };

function keep(id, blob, mine = false) {
  if (!files.has(id)) files.set(id, { blob, url: URL.createObjectURL(blob), mine });
  if (S.roomCode) socket.emit('file:have', { ids: [id] });
  emit('file:ready', id);
}

// ---------- adding your own ----------
/** Reads a picked audio file: name, artist, cover and length. Returns a song ready to add, or throws a message. */
export async function readFile(file) {
  if (!/^audio\//.test(file.type) && !/\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i.test(file.name)) throw new Error(`“${file.name}” isn’t an audio file.`);
  if (file.size > 80 * 1024 * 1024) throw new Error(`“${file.name}” is bigger than 80 MB.`);
  const [id, tags, duration] = await Promise.all([songId(file), readTags(file).catch(() => ({})), lengthOf(file)]);
  if (!duration) throw new Error(`This browser can’t play “${file.name}”.`);
  const type = file.type || { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac' }[file.name.split('.').pop().toLowerCase()] || 'audio/mpeg';
  keep(id, new Blob([file], { type }), true);
  return {
    src: 'file', ref: id, type: 'audio', bg: true, title: tags.title || file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim(), author: tags.artist || '',
    duration, size: file.size, mime: type.split(';')[0], art: tags.picture ? await makeCover(tags.picture).catch(() => '') : '',
  };
}
/** Puts a song from the library (already on this device) back in memory. */
export function adoptFile(id, blob) { keep(id, blob, true); }

on('room:entered', () => { const ids = [...files.keys()]; if (ids.length) socket.emit('file:have', { ids }); });
on('room:rejoined', () => { const ids = [...files.keys()]; if (ids.length) socket.emit('file:have', { ids }); });

// ---------- getting one from a friend ----------
export function fetchFile(item) {
  if (files.has(item.ref)) return Promise.resolve(files.get(item.ref));
  const busy = loading.get(item.ref);
  if (busy) return busy.promise;
  const job = { got: 0, size: item.size || 1 };
  loading.set(item.ref, job);
  job.promise = (async () => {
    // Nobody here has it, and whoever brought it isn't here either: it can't come any more.
    let found = '', none = false;
    const lost = () => none && !S.room?.users.some(u => u.pid === item.byPid);
    for (let round = 0; round < 3 && !lost(); round++) {
      const r = await ask('file:find', { id: item.ref });
      none = !!r?.ok && !r.from.length;
      for (const from of r?.from || []) {
        found = S.room?.users.find(u => u.id === from)?.name || 'a friend';
        for (const route of S.offline ? [relayed] : [direct, relayed]) { // without internet we already have a line between the phones
          job.got = 0;
          try {
            const blob = await route(from, item, job);
            if (blob.size !== item.size) throw new Error('incomplete');
            keep(item.ref, blob);
            return files.get(item.ref);
          } catch (e) { console.info('file', route.name, e.message); }
        }
      }
      if (!lost()) await new Promise(done => setTimeout(done, 1500 * (round + 1)));
    }
    const mine = item.byPid === S.myPid, its = `${item.by || 'a friend'}’s phone`;
    throw Object.assign(new Error(`This phone doesn’t have the song${mine ? ' any more' : ''}. ${mine ? 'Pick it again from your files.' : found ? `It didn’t get here from ${found}’s phone.${S.offline ? '' : ' It may work when you’re both on Wi-Fi.'}`
      : S.room?.users.some(u => u.pid === item.byPid) ? `It’s on ${its}, which doesn’t answer.` : `It was on ${its}, and they’ve left.`}`), { lost: lost() });
  })().finally(() => loading.delete(item.ref));
  return job.promise;
}

const conns = new Map(); // "peer:id:role" -> RTCPeerConnection
const send = (to, id, data) => socket.emit('rtc:signal', { to, data: { ch: 'file', id, ...data } });
const later = (ms, msg) => new Promise((_, no) => setTimeout(() => no(new Error(msg)), ms));

function connection(peer, id, role) {
  const key = `${peer}:${id}:${role}`;
  conns.get(key)?.close();
  const pc = new RTCPeerConnection({ iceServers: S.config.iceServers });
  pc.waiting = [];
  conns.set(key, pc);
  pc.onicecandidate = e => e.candidate && send(peer, id, { kind: 'ice', role, candidate: e.candidate });
  pc.done = () => { pc.close(); if (conns.get(key) === pc) conns.delete(key); };
  return pc;
}
async function direct(from, item, job) {
  if (!window.RTCPeerConnection) throw new Error('no WebRTC');
  const pc = connection(from, item.ref, 'get');
  const ch = pc.createDataChannel('song', { ordered: true });
  ch.binaryType = 'arraybuffer';
  const parts = [];
  try {
    const opened = new Promise((ok, no) => { ch.onopen = ok; ch.onerror = () => no(new Error('channel')); });
    const finished = new Promise((ok, no) => {
      let quiet = setTimeout(() => no(new Error('stalled')), 15000);
      ch.onmessage = ({ data }) => {
        clearTimeout(quiet);
        parts.push(data);
        job.got += data.byteLength;
        emit('file:progress', item.ref);
        if (job.got >= item.size) ok(); else quiet = setTimeout(() => no(new Error('stalled')), 8000);
      };
      ch.onclose = () => (job.got >= item.size ? ok() : no(new Error('closed')));
    });
    finished.catch(() => {});
    await pc.setLocalDescription(await pc.createOffer());
    send(from, item.ref, { kind: 'offer', sdp: pc.localDescription });
    await Promise.race([opened, later(6000, 'no direct connection')]);
    await finished;
    return new Blob(parts, { type: item.mime || 'audio/mpeg' });
  } finally { pc.done(); }
}

// ---------- giving one to a friend ----------
async function give(from, id, sdp) {
  const f = files.get(id);
  if (!f) return;
  const pc = connection(from, id, 'give');
  pc.ondatachannel = ({ channel }) => {
    channel.bufferedAmountLowThreshold = 256 * 1024;
    const run = async () => {
      const buf = await f.blob.arrayBuffer();
      for (let at = 0; at < buf.byteLength; at += CHUNK) {
        if (channel.readyState !== 'open') return;
        if (channel.bufferedAmount > 1024 * 1024) await new Promise(ok => { channel.onbufferedamountlow = ok; setTimeout(ok, 3000); });
        channel.send(buf.slice(at, at + CHUNK));
      }
    };
    if (channel.readyState === 'open') run(); else channel.onopen = run;
  };
  pc.onconnectionstatechange = () => { if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) pc.done(); };
  await pc.setRemoteDescription(sdp);
  await pc.setLocalDescription(await pc.createAnswer());
  send(from, id, { kind: 'answer', sdp: pc.localDescription });
  await addWaiting(pc);
}
const addWaiting = async pc => { for (const c of pc.waiting.splice(0)) await pc.addIceCandidate(c).catch(() => {}); };
let chain = Promise.resolve();
socket.on('rtc:signal', ({ from, data }) => {
  if (data?.ch !== 'file') return;
  chain = chain.then(async () => {
    if (data.kind === 'offer') return give(from, data.id, data.sdp);
    // My "get" talks to their "give", and the other way round.
    const pc = conns.get(`${from}:${data.id}:${data.kind === 'answer' || data.role === 'give' ? 'get' : 'give'}`);
    if (!pc) return;
    if (data.kind === 'answer') { await pc.setRemoteDescription(data.sdp); await addWaiting(pc); }
    else if (data.kind === 'ice') { if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {}); else pc.waiting.push(data.candidate); }
  }).catch(e => console.info('file signal', e.message));
});

// ---------- the backup route, through the server ----------
const pulls = new Map(); // "from:id" -> chunk handler
const refusals = new Map(); // "from:id" -> give up
socket.on('file:refused', ({ from, id }) => refusals.get(`${from}:${id}`)?.(new Error('the server’s daily traffic is used up')));
socket.on('file:chunk', ({ from, id, seq, data }) => pulls.get(`${from}:${id}`)?.(seq, data));
socket.on('file:pull', async ({ from, id, seq }) => {
  const f = files.get(id);
  if (f && seq * RELAY < f.blob.size) socket.emit('file:chunk', { to: from, id, seq, data: await f.blob.slice(seq * RELAY, (seq + 1) * RELAY).arrayBuffer() });
});
async function relayed(from, item, job) {
  const total = Math.ceil(item.size / RELAY), parts = new Array(total), key = `${from}:${item.ref}`;
  let next = 0, done = 0;
  try {
    await new Promise((ok, no) => {
      let quiet;
      const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => no(new Error('relay stalled')), 9000); };
      const pull = seq => socket.emit('file:pull', { to: from, id: item.ref, seq });
      const again = setInterval(() => { for (let i = 0; i < next; i++) if (!parts[i]) { pull(i); break; } }, 2500); // a lost piece
      const finish = fn => v => { clearInterval(again); clearTimeout(quiet); fn(v); };
      ok = finish(ok); no = finish(no);
      refusals.set(key, no);
      pulls.set(key, (seq, data) => {
        if (parts[seq] || seq >= total) return;
        parts[seq] = data; done++;
        job.got += data.byteLength;
        emit('file:progress', item.ref);
        alive();
        if (done === total) ok(); else if (next < total) pull(next++);
      });
      alive();
      while (next < Math.min(6, total)) pull(next++);
    });
    return new Blob(parts, { type: item.mime || 'audio/mpeg' });
  } finally { pulls.delete(key); refusals.delete(key); }
}

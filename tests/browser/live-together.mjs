// The second half of the live-site test: friends, a guest, a radio show, earbuds, the dance floor, and a jam with the internet
// really switched off. live.mjs runs it against the real site; it works against any address, a local one included.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { io } from 'socket.io-client';
import { startChrome } from './chrome.mjs';
import { wait } from '../helpers.mjs';

const J = fn => fn; // marks code that runs in the page
const menu = async (p, label) => { await p.tap('#roomMenuBtn'); await p.run(J(l => [...document.querySelectorAll('.menu button')].find(b => b.textContent === l).click()), label); await wait(400); };
const playing = J(() => { const j = window.__jam; return j.S.room && !j.audio.paused && j.audio.currentTime > 0.4 && !j.syncInfo().hush; });
const startedAt = J(() => performance.timeOrigin + performance.now() - window.__jam.audio.currentTime * 1000);
const apart = async (a, b) => { const all = []; for (let i = 0; i < 5; i++) { const [x, y] = await Promise.all([a.run(startedAt), b.run(startedAt)]); all.push(Math.abs(x - y)); await wait(400); } return Math.round(all.sort((x, y) => x - y)[2]); };

/** Notes what every direct connection of a page goes through, for the day one fails. */
const watchCalls = `{ const Real = window.RTCPeerConnection; window.__calls = [];
  window.RTCPeerConnection = class extends Real {
    constructor(...a) {
      super(...a);
      const c = { at: Math.round(performance.now()), states: [], mine: [], theirs: [] }, t0 = performance.now(), note = x => c.states.push(x + ' ' + Math.round(performance.now() - t0));
      window.__calls.push(c); this.note = c;
      this.addEventListener('iceconnectionstatechange', () => note(this.iceConnectionState)); this.addEventListener('signalingstatechange', () => note(this.signalingState)); this.addEventListener('track', () => note('track'));
      this.addEventListener('icecandidate', e => e.candidate && c.mine.push(e.candidate.candidate.split(' ').slice(2, 8).join(' ')));
      this.addEventListener('icecandidateerror', e => note('error ' + e.errorCode));
    }
    addIceCandidate(x) { this.note.theirs.push(String(x?.candidate).split(' ').slice(2, 8).join(' ')); return super.addIceCandidate(x); }
  }; }`;
const calls = J(() => JSON.stringify({ calls: window.__calls, voices: [...document.querySelectorAll('audio[data-speaker]')].map(a => ({ paused: a.paused, t: a.currentTime, ready: a.readyState, track: a.srcObject?.getAudioTracks()[0]?.readyState, muted: a.srcObject?.getAudioTracks()[0]?.muted })), show: window.__jam.S.room?.show, me: window.__jam.socket.id, toast: document.querySelector('#toast')?.textContent }));

export async function together({ chrome, site, check, shot, songs, find = 'love' }) {
  const host = await chrome.person(site, { name: 'Asha', face: '🦊', before: watchCalls });
  await host.tap('#startBtn');
  await host.until(J(() => window.__jam.S.roomCode), 'a room', 90000);
  await host.run(J(t => window.__jam.socket.emitWithAck('song:add', { tracks: t, mode: 'now' })), songs);
  await host.until(playing, 'music', 30000);
  const code = await host.run(J(() => window.__jam.S.roomCode));
  const phone = await chrome.person(`${site}/r/${code}`, { name: 'Priya', phone: true, before: watchCalls });
  await phone.tap('#joinGo');
  await phone.until(playing, 'music on the phone', 30000);

  // ---------- friends ---------- (with accounts, a person's user ID stands behind the name)
  await host.tap('#tab-people');
  await host.run(J(() => { [...document.querySelectorAll('#peopleList li')].find(x => x.querySelector('b').firstChild.textContent === 'Priya').querySelector('.icon').click(); [...document.querySelectorAll('.menu button')].find(b => b.textContent === 'Add as a friend').click(); }));
  await phone.until(J(() => document.querySelector('.knock')?.textContent.includes('Asha wants to be friends')), 'the question', 12000);
  await phone.tap('.knock .primary');
  await host.until(J(() => document.querySelector('#toast').textContent === 'You and Priya are friends now'), 'the yes', 12000);
  await phone.run(J(() => window.__jam.go('home')));
  await phone.until(J(() => document.querySelector('#friendCards .grow span')?.textContent === 'Here with you'), 'the friend on Home', 15000);
  check(true, 'two people become friends, and Home shows where the other is');
  await shot(phone, 'friends');
  await phone.run(J(() => window.__jam.go('room')));

  // ---------- a guest who only adds songs ----------
  const guest = await chrome.person(`${site}/r/${code}?guest=1`, { name: 'Zoya', phone: true });
  await guest.until(J(() => document.querySelector('#joinGo').textContent === 'Add songs'), 'the guest invite', 20000);
  await guest.tap('#joinGo');
  await guest.until(J(() => window.__jam.S.roomCode && document.body.dataset.view === 'search'), 'the search page', 20000);
  await guest.type('#searchInput', find);
  await guest.until(J(() => [...document.querySelectorAll('#searchResults .song')].some(s => s.querySelector('b')?.textContent.trim() && s.querySelector('.acts .icon'))), 'songs to add', 20000);
  const theirs = J(() => window.__jam.S.room.queue.some(q => q.by === 'Zoya'));
  for (let i = 1; i <= 4 && !(await host.run(theirs)); i++) { await guest.tap(`#searchResults .song:nth-child(${i}) .acts .icon`); await wait(2000); } // the first may be in the queue already
  await host.until(theirs, 'the guest’s song', 15000);
  check(await guest.run(J(() => window.__jam.audio.paused)), 'a guest scans, searches and adds a song, and their phone stays silent');

  // ---------- a phone's whole screen ---------- (as far as the Android app gets before the picture itself: that's tested on virtual phones, see tests/android)
  const live = await host.run(J(() => document.querySelector('meta[name="jam-live-url"]')?.content)) || site;
  const app = io(live, { path: '/api/socket-io', addTrailingSlash: false, transports: ['websocket'], forceNew: true, reconnection: false }), ended = new Promise(r => app.once('screen:end', e => r(e.why)));
  const { ticket } = await phone.run(J(() => window.__jam.socket.emitWithAck('screen:ticket')));
  const about = await app.timeout(20000).emitWithAck('screen:look', { ticket }), came = await app.timeout(20000).emitWithAck('screen:join', { ticket });
  await host.until(J(() => window.__jam.S.room.sharer?.name === 'Priya'), 'the phone that shares', 15000);
  await phone.run(J(() => window.__jam.socket.emit('screen:stop')));
  check(about.name === 'Priya' && about.others >= 1 && came.ok && await ended === 'page', 'the Android app gets in with a ticket, everyone hears about it, and Stop on the page ends it');
  app.close();
  const [own] = await fetch(`${site}/.well-known/assetlinks.json`, { redirect: 'error' }).then(x => x.json()).catch(() => []);
  check(own?.target?.package_name === 'me.sumitlabs.humtaal', 'the site says which Android app belongs to it');

  // ---------- a radio show ----------
  await menu(host, 'Go on air');
  await host.tap('dialog.confirm .primary');
  await phone.until(J(() => !document.querySelector('#onAir').hidden), 'the lamp', 12000);
  await phone.until(J(() => [...document.querySelectorAll('audio[data-speaker]')].some(a => a.srcObject?.getAudioTracks()[0]?.readyState === 'live' && !a.paused && a.currentTime > 0.5)), 'the voice', 30000)
    .catch(async e => { for (const p of [host, phone]) console.log(`     ${await p.run(calls)}`); throw e; });
  await phone.until(J(() => window.__jam.audio.volume < 0.35), 'the music dipping', 10000);
  check(true, 'a radio show: the host is heard, and the music dips under the voice');
  await shot(phone, 'show');
  await menu(host, 'End the show');
  await host.tap('dialog.confirm .primary');
  await phone.until(J(() => document.querySelector('#onAir').hidden && window.__jam.audio.volume > 0.9), 'the end of the show', 12000);

  // ---------- Bluetooth earbuds, on a phone that pretends to have them ----------
  const buds = await chrome.person(`${site}/r/${code}`, { name: 'Kabir', phone: true, before: readFileSync(new URL('./pretend-phone.js', import.meta.url), 'utf8') });
  await buds.run(J(() => window.__phone.connect()));
  await buds.tap('#joinGo');
  await buds.until(playing, 'music in the earbuds', 30000);
  for (const p of [host, buds]) { await p.tap('#tab-people'); await p.tap('#voiceJoin'); await wait(500); }
  const heard = J(() => window.__phone.music() === 'earbuds' && window.__phone.voices() === 'earbuds' && !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.3);
  await buds.until(heard, 'voice and music in the earbuds', 30000).catch(() => {});
  check(await buds.run(heard), 'with Bluetooth earbuds and voice on, the friend and the music are both heard', await buds.run(J(() => `on a pretend phone; music: ${window.__phone.music()}, voice: ${window.__phone.voices() || 'none'}`)));
  await buds.tap('#voiceLeave'); await wait(2500);
  check(await buds.run(J(() => window.__phone.music() === 'earbuds' && !window.__jam.audio.paused)), 'and after leaving voice the music plays on in the earbuds');
  await host.tap('#voiceLeave');

  // ---------- the dance floor ----------
  await menu(host, 'Dance floor');
  await host.until(J(() => document.querySelectorAll('.dancer').length === 4), 'everyone on the floor', 12000);
  await menu(phone, 'Dance floor');
  await phone.until(J(() => document.querySelectorAll('.dancer').length === 4), 'the floor on the phone', 12000);
  await phone.tap('#floorMoves button:nth-child(5)');
  await host.until(J(() => [...document.querySelectorAll('.dancer.arms')].some(d => d.textContent.includes('Priya'))), 'the move', 10000);
  check(true, 'the dance floor: everyone is on it, and a move shows on the other screen');
  await wait(600);
  await shot(host, 'floor');
  await host.run(J(() => window.__jam.socket.emitWithAck('room:end', {}).then(() => {})));
  const all = [host, phone, guest, buds];
  check(!all.some(p => p.errors.length), 'no errors on these pages', all.flatMap(p => p.errors).join(' | ').slice(0, 400));
  for (const p of all) await p.quit();
}

/** A browser whose whole internet goes through one small door here, so that it can be shut. */
async function browserWithADoor(port, bypass = '') {
  const open = new Set(), keep = s => { open.add(s); s.on('close', () => open.delete(s)); s.on('error', () => {}); return s; };
  const door = createServer((req, res) => res.writeHead(502).end());
  door.on('connect', (req, inner, head) => {
    const [host, p] = req.url.split(':'), outer = keep(connect(Number(p), host, () => { inner.write('HTTP/1.1 200 OK\r\n\r\n'); outer.write(head); outer.pipe(inner); inner.pipe(outer); }));
    keep(inner); outer.on('error', () => inner.destroy()); inner.on('error', () => outer.destroy());
  });
  door.on('connection', keep);
  await new Promise(r => door.listen(port, '127.0.0.1', r));
  const chrome = await startChrome({ port: port + 1, internet: true, args: [`--proxy-server=http://127.0.0.1:${port}`, ...(bypass ? [`--proxy-bypass-list=${bypass}`] : [])] });
  return { chrome, shut: () => { door.close(); for (const s of open) s.destroy(); }, stop: () => chrome.stop() };
}

export async function withoutInternet({ site, check, shot, files, bypass, cut = async () => {} }) {
  const { chrome, shut, stop } = await browserWithADoor(4310, bypass);
  try {
    const host = await chrome.person(site, { name: 'Asha', face: '🦊', phone: true }), friend = await chrome.person(site, { name: 'Priya', phone: true });
    for (const p of [host, friend]) await p.until(J(async () => !!(await caches.match(document.querySelector('meta[name="jam-offline"]').content)) && !!navigator.serviceWorker.controller), 'the app being kept on the phone', 40000);
    shut(); await cut();
    const gone = await host.run(J(() => fetch(`/readyz?${Date.now()}`).then(() => 'still there', () => 'gone')));
    // A camera that sees whatever is on the other phone's screen: its picture is drawn from the other page's code.
    const camera = J(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 640, height: 640 }), x = c.getContext('2d');
      window.__see = null;
      setInterval(() => { x.fillStyle = '#ddd'; x.fillRect(0, 0, 640, 640); if (window.__see) x.drawImage(window.__see, 90, 90, 460, 460); }, 80);
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async o => (o.video ? c.captureStream(15) : real(o));
    });
    const see = async (eye, screen) => {
      const svg = await screen.run(J(() => { const s = document.querySelector('#offQr svg').cloneNode(true); s.setAttribute('width', 400); s.setAttribute('height', 400); return new XMLSerializer().serializeToString(s); }));
      await eye.run(J(s => new Promise(done => { const i = new Image(); i.onload = () => { window.__see = i; done(); }; i.src = `data:image/svg+xml,${encodeURIComponent(s)}`; })), svg);
    };
    for (const p of [host, friend]) { await p.open(site); await p.run(camera); }
    check(gone === 'gone' && await host.run(J(() => !window.__jam.socket.connected && !!document.querySelector('#offlineBtn')?.offsetParent)), 'with the internet switched off, the site still opens');
    await host.tap('#offlineBtn'); await host.tap('#offStart');
    await host.until(J(() => window.__jam.S.offline && window.__jam.S.roomCode && !document.querySelector('[data-step="show"]').hidden), 'the host’s code', 20000);
    await shot(host, 'offline');
    await friend.tap('#offlineBtn'); await friend.tap('#offJoin');
    await friend.until(J(() => !document.querySelector('[data-step="scan"]').hidden), 'the camera', 10000);
    await see(friend, host);
    await friend.until(J(() => !document.querySelector('[data-step="show"]').hidden), 'the friend’s code', 15000);
    await host.tap('#offNext');
    await see(host, friend);
    await friend.until(J(() => window.__jam.S.offline && window.__jam.S.roomCode), 'being in the room', 25000);
    await host.send('DOM.enable');
    const { root } = await host.send('DOM.getDocument'), { nodeId } = await host.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#filePicker' });
    await host.send('DOM.setFileInputFiles', { nodeId, files });
    for (const p of [host, friend]) await p.until(playing, 'music from the host’s phone', 30000);
    await wait(4000);
    const ms = await apart(host, friend);
    check(ms < 80, 'two scans, and a song plays on both phones without any internet', `${ms} ms apart`);
    await friend.tap('#reacts [data-e="🔥"]');
    await host.until(J(() => document.querySelector('.pin')), 'the pin', 10000);
    await shot(friend, 'offline-room');
    check(true, 'reactions work there too');
  } finally { shut(); await stop(); }
}
/** A plain tune, made here: there's no internet to fetch one from. */
export function tune(seconds = 24, rate = 22050) {
  const n = seconds * rate, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  const notes = [262, 330, 392, 523, 392, 330];
  for (let i = 0; i < n; i++) { const t = i / rate, k = Math.floor(t * 2) % notes.length, x = (t * 2) % 1; b.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * notes[k] * t) * Math.min(1, x * 20) * (1 - x)), 44 + i * 2); }
  return b;
}

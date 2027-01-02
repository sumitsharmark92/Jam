// The whole app, used by several people in real Chrome windows: phones and laptops, each with their own
// storage, taps and sound. Only the internet is replaced (generated tones, a stand-in YouTube player).
//   xvfb-run -a node tests/browser/app.mjs            add a word to run only sections containing it (or several: 'chat|queue')
//   PORT=4320 …                                       a second one beside the first, on ports of its own
//   LAG=120 xvfb-run -a node tests/browser/app.mjs    the same with a server that's far away (120 ms each way)
//   ACCOUNTS=1 xvfb-run -a node tests/browser/app.mjs the same on a site with accounts, everyone signed in (as it runs online)
import { createECDH } from 'node:crypto';
import { createServer } from 'node:http';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startChrome } from './chrome.mjs';
import { homepage } from './homepage.mjs';
import { ownSongs } from './own-songs.mjs';
import { startFakeMusic } from '../fake-music.mjs';
import { person, startServer, until, wait } from '../helpers.mjs';
import { slowLine } from '../slow-line.mjs';

const only = (process.argv[2] || '').toLowerCase().split('|').filter(Boolean);
let failed = 0, passed = 0;
const check = (ok, label, note = '') => { if (ok) passed++; else failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${note !== '' && note !== undefined ? ` (${note})` : ''}`); return ok; };
const PORT = Number(process.env.PORT) || 4220, LAG = Number(process.env.LAG) || 0, BASE = `http://localhost:${LAG ? PORT + 2 : PORT}`;
const music = await startFakeMusic(PORT + 1);
const accounts = process.env.ACCOUNTS ? await (await import('../pretend-supabase.mjs')).startSupabase(PORT + 4) : null;
// A pretend push service, and this site's keys for it.
const calls = [], shop = createServer((q, r) => { q.resume(); q.on('end', () => { calls.push(q.url); r.writeHead(201); r.end(); }); }).listen(PORT + 12), pushPair = createECDH('prime256v1');
pushPair.generateKeys();
// Where letters and reports to the owner go when there are no accounts.
let deskDown = false; // when it's down, every letter is refused
const letters = [], desk = createServer((q, r) => {
  let body = '';
  q.on('data', d => { body += d; });
  q.on('end', () => { if (q.method === 'POST' && !deskDown) letters.push(JSON.parse(body)); r.writeHead(deskDown && q.method === 'POST' ? 503 : 200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }); r.end(deskDown ? '{"message":"down"}' : '{"ok":true}'); });
}).listen(PORT + 14);
const serverEnv = { METRICS_TOKEN: 'numbers', JAM_PUSH_TEST: `http://localhost:${PORT + 12}/`, PUSH_PUBLIC_KEY: pushPair.getPublicKey('base64url'), PUSH_PRIVATE_KEY: pushPair.getPrivateKey('base64url'), SPOTIFY_CLIENT_ID: '0123456789abcdef0123456789abcdef', ...(accounts ? {} : { SUPABASE_URL: `http://localhost:${PORT + 14}`, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' }), JAM_FAKE_MUSIC: music.url, JAM_DROP_MS: '5000', ...(accounts?.env || {}) };
let server = await startServer(PORT, serverEnv);
const line = LAG && await slowLine(PORT + 2, PORT, LAG);
const chrome = await startChrome({ port: 5135 + PORT, headless: process.env.HEADLESS === '1', args: ['--auto-select-desktop-capture-source=Entire screen', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion'] });
const everyone = [];
/** With accounts: a new one per section, so nobody brings songs or rooms along from an earlier test. */
let part = 0;
const idOf = name => `${(name || 'Guest').replace(/[^A-Za-z0-9]/g, '').slice(0, 14)}${part}`;
const join = async (name, opts = {}) => { const p = await chrome.person(opts.url || `${BASE}/jam`, { name, ...opts, before: `${opts.before || ''};${accounts ? accounts.written + await accounts.signedIn(name || 'Guest', { face: opts.face, id: idOf(name) }) : ''}` }); p.name = name; everyone.push(p); return p; };
/** Somebody on a slow line: the page is there, and Chrome holds the program back until `go()`. */
const slowly = async (name, url, opts = {}) => {
  const p = await join(name, { phone: true, ...opts, url: 'about:blank' });
  const letIn = await p.hold(/\/assets\/app\..*\.js$/);
  p.go = async () => { await letIn(); await p.until(J(() => window.__jam), 'the program'); };
  await p.send('Page.navigate', { url });
  await p.until(J(() => document.querySelector('.f-pill')), 'the page'); await p.painted();
  return p;
};
/** Someone without a browser window: a connection that joins and talks. */
const voiceOnly = async name => person(BASE, name, undefined, accounts ? { auth: { token: (await accounts.sessionOf(name, { id: idOf(name) })).access } } : {});
const song = i => ({ src: 'audius', ref: `fake${i}` });
const J = fn => fn; // marks code that runs in the page

const playing = p => p.until(J(() => window.__jam.S.room && !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.3 && !window.__jam.syncInfo().hush), `${p.name}: music`);
/** When each person's song started, on this computer's clock. The difference is what an ear would hear. */
const startedAt = p => p.run(J(() => { const j = window.__jam, y = window.__yt; const t = j.deck() === 'youtube' ? y.getCurrentTime() : j.deck() === 'video' ? document.querySelector('#fileVideo')?.currentTime || 0 : j.deck() === 'loud' ? j.loudTime() : j.audio.currentTime; return performance.timeOrigin + performance.now() - t * 1000; }));
const spread = async people => { const s = await Promise.all(people.map(startedAt)); return Math.round(Math.max(...s) - Math.min(...s)); };
/** Several browsers starting a song at once keep this one computer busy, so allow them a few seconds to settle. */
const settle = async (people, { good = 40, most = 60, tries = 10 } = {}) => { const first = await spread(people); let now = first; for (let i = 0; i < tries && now >= good; i++) { await wait(500); now = await spread(people); } return { ok: first < 150 && now < most, note: `${first} ms apart${now === first ? '' : `, then ${now}`}` }; };
const add = (p, tracks, mode = 'queue') => p.run(J((t, m) => new Promise(r => window.__jam.socket.timeout(5000).emit('song:add', { tracks: t, mode: m }, (e, x) => r(x)))), [].concat(tracks), mode);
const code = p => p.run(J(() => window.__jam.S.roomCode));
/** Picks files in “From this device”, as if in the phone's own file window. */
const pickFiles = async (p, files) => { await p.send('DOM.enable'); const { root } = await p.send('DOM.getDocument'), { nodeId } = await p.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#filePicker' }); await p.send('DOM.setFileInputFiles', { nodeId, files }); };
const menu = async (p, label) => { await p.more(label); await wait(300); };
const menuLeave = async p => { await p.run(J(() => { window.__jam.socket.emit('room:leave', {}); })); await p.run(J(() => window.__jam.go('room'))); await menu(p, 'Leave room'); await p.until(J(() => !window.__jam.S.roomCode), 'having left'); await wait(300); if (await p.run(J(() => document.querySelector('#recapDialog').open))) await p.tap('#recapDialog [data-close]'); };
/** What's behind "You" on the first screen: rooms, friends, parties. */
const you = async p => { await p.tap('#frontMe'); await p.until(J(() => document.querySelector('#youDialog').open), `${p.name}: the sheet behind “You”`); };
/** Nothing plays in this room any more: its last song was only on a friend's phone, and the friend has gone. */
const silence = async (p, c) => {
  await p.run(J(() => window.__jam.socket.emitWithAck('room:settings', { autoplay: false })));
  const ravi = await voiceOnly('Ravi'); await ravi.join(c);
  await ravi.ask('song:add', { tracks: [{ src: 'file', ref: 'a'.repeat(32), title: 'Hostel nights', duration: 200, size: 5e6, mime: 'audio/mpeg', art: '' }], mode: 'now' });
  await p.until(J(() => window.__jam.S.room.media?.src === 'file'), 'Ravi’s song'); ravi.socket.emit('room:leave', {});
  await p.until(J(() => !window.__jam.S.room.media), 'the silence', 20000); ravi.close();
};
/** A phone's sheet goes down again with the back button. */
const sheetDown = async p => { await p.run(J(() => { if (document.body.classList.contains('sheet')) history.back(); })); await p.until(J(() => !document.body.classList.contains('sheet')), `${p.name}: the sheet going`); await wait(300); };
async function section(name, fn) {
  if (only.length && !only.some(o => name.toLowerCase().includes(o))) return;
  console.log(`\n${name}`);
  part++;
  const from = everyone.length;
  try { await fn(); } catch (e) { failed++; console.log(`  FAIL ${name}: ${e.stack.split('\n').slice(0, 3).join(' | ')}`); for (const p of everyone.slice(from)) await p.shot(`/tmp/fail-${name.replace(/\W+/g, '-')}-${p.name || 'guest'}.png`).catch(() => {}); }
  const errors = everyone.slice(from).flatMap(p => p.errors), numbers = await fetch(`http://localhost:${PORT}/metrics`, { headers: { authorization: 'Bearer numbers' } }).then(q => q.text(), () => '');
  if (/^jam_unreadable_total/m.test(numbers)) errors.push('the server refused something a page sent'); // (its log says what)
  check(!errors.length, 'no errors on any page', errors.join(' | ').slice(0, 400));
  for (const p of everyone.splice(from)) await p.quit();
}
/** Most sections start the same way: a host with music on, and friends who joined by link. */
const SONGS = ['Slow Rain|Mira Vale', 'Night Bus Home|Kavi Rao', 'Marigold|The Terrace', 'Paper Kites|Anaya Sen', 'Neon Autorickshaw|Delhi Static', 'Chai at Four|Mira Vale', 'Long Way Down|Harbour Lights', 'Monsoon Math|Kavi Rao'];
/** Starts someone off with songs they already like. */
const liked = (list = []) => (list.length ? `try { localStorage.getItem('jam:library') || localStorage.setItem('jam:library', ${JSON.stringify(JSON.stringify({ liked: list.map(i => ({ ...song(i), type: 'audio', title: SONGS[i].split('|')[0], author: SONGS[i].split('|')[1], duration: 24, at: 1 })), playlists: [], history: [], at: 1 }))}) } catch {}` : '');
async function room(names = [], { songs = [song(4), song(9)], hostPhone = false, phones = true, likes = {} } = {}) {
  const host = await join('Asha', { face: '💗', phone: hostPhone, before: liked(likes.Asha) });
  await host.tap('#startBtn');
  await host.until(J(() => window.__jam.S.roomCode), 'a room');
  if (songs.length) { await add(host, songs, 'now'); await playing(host); }
  const c = await code(host), friends = [];
  for (const n of names) { const f = await join(n, { phone: phones, url: `${BASE}/?room=${c}`, before: liked(likes[n]) }); await f.tap('#joinGo'); await f.until(J(() => window.__jam.S.roomCode), `${n} joining`); if (songs.length) await playing(f); friends.push(f); }
  return { host, friends, code: c };
}

await homepage({ section, join, check, room, wait, playing, BASE, code, accounts });

await section('First visit', async () => {
  const a = await join(accounts ? 'Asha' : '', { phone: true });
  const seen = await a.run(J(() => {
    const shown = q => [...document.querySelectorAll(q)].filter(e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    return { h1: shown('h1').map(h => h.textContent.trim()).join(), people: shown('.f-room .f-who').length, more: shown('nav, aside, table, .card, .shelf, .rows').length, words: document.querySelector('.f-room').innerText.replace(/\s+/g, ' ') };
  }));
  check(seen.h1 === 'Same song, same second.' && seen.people === 5 && !seen.more, 'a new visitor stands in a dark room with five people in it, and there’s no menu or list to look through', `${seen.people} people, ${seen.more} other things`);
  await wait(1500);
  const moving = await a.run(J(() => document.getAnimations().length));
  check(moving < 12, 'a quiet page lets the phone rest', `${moving} things moving`);
  const live = J(() => document.documentElement.style.getPropertyValue('--live')), before = await a.run(live);
  const you = J(() => { const y = document.querySelector('.f-room .f-you'); return { on: y.classList.contains('on'), light: getComputedStyle(y.querySelector('img')).opacity, off: document.querySelector('#startBtn').disabled, says: document.querySelector('#startBtn').textContent, note: document.querySelector('.f-note').textContent }; });
  if (!accounts) { // no accounts: a name is all it takes
    const dark = await a.run(you);
    check(!/sign.?in|sign.?up|create your account|password|e-?mail/i.test(seen.words) && dark.note === 'Any name. Nothing to remember.', 'a name is the only thing OneMeet asks for', seen.words);
    check(dark.off && dark.says === 'Start' && !dark.on && dark.light === '0' && !(await code(a)), 'without a name Start stays closed, and the one in the middle is an empty outline');
    await a.type('#nameInput', 'Asha'); await wait(260);
    const lit = await a.run(you);
    check(!lit.off && lit.on && lit.light === '1', 'with one their light goes on, and Start opens');
    await a.run(J(() => document.querySelector('#nameInput').blur()));
    await a.until(J(() => window.__jam.S.myName === 'Asha'), 'the name');
  } else check((await a.run(you)).on && await a.run(J(() => document.querySelector('#nameInput').value === 'Asha')), 'whoever is signed in stands there already, with the name of their account');
  await a.tap('#frontMe'); await a.tap('#youRows button:first-child');
  await a.until(J(() => document.querySelectorAll('#searchStart .card .hit').length > 8), 'songs to choose from');
  await a.tap('#searchStart .card .hit');
  await playing(a);
  check(true, 'one tap on a song: a room, with music, no sign-up');
  await a.until(J(() => document.querySelector('#nowTitle').textContent === 'Slow Rain'), 'the title');
  await a.until([was => document.documentElement.style.getPropertyValue('--live') !== was, before], 'the song’s colour');
  check(true, 'the app takes the colour of the cover', await a.run(live));
  check(await a.run(J(() => navigator.mediaSession.metadata.title === 'Slow Rain' && navigator.mediaSession.metadata.artwork.length > 0)), 'title and cover are on the lock screen');
  await a.tap('#inviteBtn');
  await a.until(J(() => document.querySelector('#inviteDialog').open && document.querySelector('#inviteQr svg path, #inviteQr svg rect')), 'the QR code');
  check((await a.text('#inviteCode')) === await code(a), 'then shows the QR code and room code');
  await a.until(J(() => document.querySelector('#roomName').textContent === 'Asha’s room'), 'the room being named');
  check(true, 'the room is named after them');
});

if (!accounts) await section('Just a name', async () => {
  // Three people, two of them called Sumit. Nobody signs in anywhere.
  const a = await join('', { phone: true });
  await a.type('#nameInput', 'Sumit');
  await a.tap('#startBtn');
  await a.until(J(() => !!window.__jam.S.roomCode), 'the room');
  check((await a.text('#roomName')) === 'Sumit’s room', 'type a name, tap Start: a room of your own', await a.text('#roomName'));
  const b = await join('', { phone: true });
  await b.type('#nameInput', 'Sumit');
  await b.type('#codeInput', await code(a));
  check((await b.text('#startBtn')) === 'Join', 'with a code in the other field the same button says Join');
  await b.tap('#startBtn');
  await b.until(J(() => !!window.__jam.S.roomCode), 'the room');
  check(!await b.run(J(() => document.querySelector('#joinDialog').open)), 'name, code, Join: in, and nobody asks again');
  check((await b.text('#toast')) === 'Your name stays in this room. Voice and screen go phone to phone. Nothing is sold.', 'the first time, one line says what becomes of that name', await b.text('#toast'));
  check(await a.run(J(() => !localStorage.getItem('jam:told') && !document.querySelector('#toast').textContent.includes('Your name'))), 'not to somebody in a room of their own');
  await b.run(J(() => { document.querySelector('#toast').replaceChildren(); window.__jam.socket.emit('room:leave', {}); })); await b.open(`${BASE}/jam`);
  await b.type('#codeInput', await code(a)); await b.tap('#startBtn');
  await b.until(J(() => !!window.__jam.S.roomCode), 'the room again'); await wait(300);
  check(await b.run(J(() => localStorage.getItem('jam:told') === '1' && !document.querySelector('#toast').textContent.includes('Your name'))), 'and never again');
  await a.until(J(() => window.__jam.S.room.users.length === 2), 'both');
  const both = await a.run(J(() => window.__jam.S.room.users.map(u => ({ name: u.name, pid: u.pid, role: u.role }))));
  check(both.every(u => u.name === 'Sumit') && both[0].pid !== both[1].pid && both.filter(u => u.role === 'owner').length === 1, 'two people with the same name are still two people, and only one is the owner', JSON.stringify(both));
  await b.run(J(() => window.__jam.socket.emitWithAck('chat:send', { text: 'hello from the other one' })));
  await a.until(J(() => [...document.querySelectorAll('.msg')].some(m => m.textContent.includes('hello from the other one'))), 'the message');
  // Their message, to the owner of OneMeet. It says "Sent" only when it was.
  await a.tab('chat');
  await a.run(J(() => [...document.querySelectorAll('.msg')].find(m => m.textContent.includes('hello from the other one')).setAttribute('data-wanted', '')));
  await a.tap('.msg[data-wanted] .m-text');
  await a.tap('.msg[data-wanted] .m-tools [aria-label^="Report"]');
  await a.until(J(() => document.querySelector('#reportDialog').open), 'the report');
  check((await a.text('#reportQuote')) === 'hello from the other one' && (await a.text('#reportWhere')).includes('this message, both names and the room'), 'a report shows what’s sent, and to whom', await a.text('#reportWhere'));
  await a.tap('#reportReasons label');
  await a.type('#reportNote', 'please look');
  await a.run(J(() => { document.querySelector('#reportBlock').checked = false; }));
  deskDown = true;
  await a.tap('#reportSend');
  await a.until(J(() => document.querySelector('#reportError').textContent.startsWith('Not sent.')), 'what became of it');
  check(await a.run(J(() => document.querySelector('#reportDialog').open && document.querySelector('#reportNote').value === 'please look' && document.querySelector('#toast').textContent !== 'Sent')) && !letters.length, 'when it can’t be sent it says “Not sent”, and what they wrote is still there', await a.text('#reportError'));
  deskDown = false;
  await a.tap('#reportSend');
  await a.until(J(() => !document.querySelector('#reportDialog').open && document.querySelector('#toast').textContent === 'Sent'), '“Sent”');
  const letter = letters[0]?.args.text || '';
  check(letters.length === 1 && letters[0].action === 'contact' && /REPORT: Bullying/.test(letter) && letter.includes('a message by Sumit: “hello from the other one”') && letter.includes(`Room: Sumit’s room (${await code(a)})`) && letter.includes('From: Sumit') && letter.includes('please look'), 'a report reaches the owner without an account: the message, the name and the room', letter.replace(/\n/g, ' | '));
  await a.tab('people');
  await a.run(J(() => [...document.querySelectorAll('.person')].find(li => !li.textContent.includes('(you)')).querySelector('button').click()));
  await wait(400);
  const offers = await a.run(J(() => [...document.querySelectorAll('.menu button')].map(x => x.textContent.trim())));
  check(offers.some(t => t.startsWith('Block')) && offers.includes('Report'), 'blocking and reporting a person work without an account', offers.join(', '));
  await a.run(J(() => [...document.querySelectorAll('.menu button')].find(x => x.textContent.trim().startsWith('Block')).click()));
  await wait(400);
  await a.run(J(() => [...document.querySelectorAll('dialog[open] button')].find(x => x.textContent.trim() === 'Block').click()));
  await a.until(J(() => ![...document.querySelectorAll('.msg')].some(m => m.textContent.includes('hello from the other one'))), 'their words gone');
  check(true, 'and what they wrote disappears for whoever blocked them');
});

if (!accounts) await section('Connect Spotify', async () => {
  // Spotify itself is a stand-in here: its page, its pass and its answers.
  const spotify = `(() => {
    const real = window.fetch, song = (name, artist) => ({ type: 'track', name, artists: [{ name: artist }], duration_ms: 200000 }), say = (o, status = 200) => new Response(JSON.stringify(o), { status });
    window.asked = [];
    window.fetch = async (url, o) => {
      const u = String(url);
      if (u === 'https://accounts.spotify.com/api/token') { window.asked.push(Object.fromEntries(o.body)); return say({ access_token: 'pass' }); }
      if (!u.startsWith('https://api.spotify.com/v1')) return real(url, o);
      if (o.headers.authorization !== 'Bearer pass') return say({}, 401);
      if (localStorage.getItem('test:guest')) return say({}, 403);
      if (u.includes('/me/playlists')) return say({ items: [{ id: 'a', name: 'Road trip' }, { id: 'b', name: 'Closed one' }], next: null });
      if (u.includes('/me/tracks')) return say({ items: [{ track: song('Tum Hi Ho', 'Arijit Singh') }], next: null });
      if (u.includes('/playlists/a/items')) { const at = Number(new URL(u).searchParams.get('offset')); return say({ items: Array.from({ length: at ? 5 : 50 }, (_, i) => ({ item: song('Song ' + (at + i + 1), 'Somebody') })), next: at ? null : 'more' }); }
      return say({}, 403);
    };
  })()`;
  const a = await join('Asha', { phone: true, before: spotify });
  await a.run(J(() => document.querySelector('#bringDialog').showModal()));
  check(await a.run(J(() => !document.querySelector('#bringSpotify').hidden)), 'the way to Spotify is there once the owner has set it up');
  const come = async (state = '') => {
    const { state: right } = await a.run(J(() => { const s = { state: 'st', verifier: 'v'.repeat(64), room: '', at: Date.now() }; localStorage.setItem('jam:spotify', JSON.stringify(s)); return s; }));
    await a.open(`${BASE}/spotify?code=abc&state=${state || right}`);
  };
  await come();
  await a.until(J(() => document.querySelectorAll('#bringLists li').length === 2), 'the playlists');
  const got = await a.run(J(() => ({ lists: [...document.querySelectorAll('#bringLists li')].map(x => x.textContent), note: document.querySelector('#bringNote').textContent, url: location.href, asked: window.asked[0], left: localStorage.getItem('jam:spotify') })));
  check(/Liked songs1 song/.test(got.lists[0]) && /Road trip55 songs/.test(got.lists[1]) && /one playlist closed/.test(got.note), 'liked songs and playlists come along whole, and a closed one is mentioned', `${got.lists.join(' | ')} | ${got.note}`);
  check(got.url === `${BASE}/` && !got.left && got.asked.code_verifier.length === 64 && !('client_secret' in got.asked) && got.asked.redirect_uri === `${BASE}/spotify`, 'no secret is sent, and nothing of the sign-in stays behind', got.url);
  await a.tap('#bringKeep');
  await a.until(J(() => document.body.textContent.includes('Road trip')), 'the library');
  await come('somebody-elses');
  await a.until(J(() => document.querySelector('#bringDialog').open), 'the answer');
  check((await a.text('#bringNote')).includes('Connect to Spotify again') && !(await a.run(J(() => window.asked.length))), 'an answer that doesn’t belong to this browser is refused');
  await a.run(J(() => localStorage.setItem('test:guest', '1')));
  await come();
  await a.until(J(() => document.querySelector('#bringNote').textContent.includes('Spotify list')), 'why not');
  check(await a.run(J(() => document.querySelector('#bringHow').open)), 'somebody who isn’t on Spotify’s list is shown the way that works for everybody');
});

await section('Friends join and stay in step', async () => {
  const { host, friends: [phone, laptop], code: c } = await room(['Priya', 'Kabir']);
  await wait(3500);
  const three = await settle([host, phone, laptop]);
  check(three.ok, 'three devices play the same moment', three.note);
  check(await phone.run(J(() => document.querySelectorAll('#row .seat').length === 3 && !!document.querySelector('#row .seat.me'))), 'everyone stands in a light of their own, and you know which is yours');
  const late = await join('Meera', { phone: true, url: `${BASE}/r/${c}` });
  await late.until(J(() => document.querySelector('#joinDialog')?.open && document.querySelector('#joinHost').textContent.includes('Asha')), 'the invite page');
  check((await late.text('#joinLine')).includes('Neon Autorickshaw'), 'the invite page shows who’s hosting and what’s on');
  await late.tap('#joinGo');
  await playing(late);
  await wait(2500);
  const landed = await settle([host, late]);
  check(landed.ok, 'someone who joins mid-song lands in the same spot', landed.note);

  await host.tap('#playBtn');
  await phone.until(J(() => window.__jam.audio.paused), 'the pause');
  const stops = await Promise.all([host, phone, laptop].map(p => p.run(J(() => window.__jam.audio.currentTime))));
  check(Math.max(...stops) - Math.min(...stops) < 0.45, 'the host’s pause stops everyone at the same place', stops.map(x => x.toFixed(2)).join(', '));
  await host.tap('#playBtn');
  await playing(phone); await wait(2200);
  check((await spread([host, phone, laptop])) < 60, 'play starts everyone together', `${await spread([host, phone, laptop])} ms apart`);
  await host.run(J(() => { const s = document.querySelector('#seek'); s.value = 700; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); }));
  await phone.until(J(() => window.__jam.audio.currentTime > 18), 'the seek');
  await wait(2000);
  check((await spread([host, phone, laptop])) < 60, 'moving along the line moves everyone', `${await spread([host, phone, laptop])} ms apart`);
  await phone.until(J(() => window.__jam.plan().item.title === 'Copper Wire' && window.__jam.audio.currentTime > 1.5), 'the next song', 15000);
  await wait(1500);
  const four = await settle([host, phone, laptop, late]);
  check(four.ok, 'the next song starts together too', four.note);
  const length = await laptop.run(J(() => window.__jam.S.room.media.duration));
  check(Math.abs(length - 26.4) < 0.1, 'its real length replaces the catalogue’s, so nothing is cut off at the end', `${length} s instead of 27`);
});

await section('A friend’s invite', async () => {
  const { host, code: c } = await room([]), link = `/r/${c}?song=audius.fake4`; // the song that's on goes along, for when nothing is on any more
  await host.tap('#inviteBtn');
  await host.until(J(() => document.querySelector('#inviteDialog').open), 'the invite');
  const apps = await host.run(J(() => Object.fromEntries([...document.querySelectorAll('#inviteApps .invite-app')].map(a => [a.dataset.app, [a.innerText.trim(), decodeURIComponent(a.href || ''), a.target || '']]))));
  check(['whatsapp', 'instagram', 'telegram', 'mail'].every(k => apps[k]) && !apps.sms, 'the invite has WhatsApp, Instagram and other apps', Object.values(apps).map(a => a[0]).join(', '));
  check(apps.whatsapp[1].startsWith('https://wa.me/?text=') && apps.whatsapp[1].endsWith(link) && apps.whatsapp[2] === '_blank', 'WhatsApp gets the words and the link, and the room stays open', apps.whatsapp[1]);
  check(apps.telegram[1].includes(`${link}&text=`) && apps.mail[1].includes(link), 'so do Telegram and email', apps.telegram[1]);
  await host.tap('#inviteKind [data-v="guest"]');
  check(await host.run(J(() => decodeURIComponent(document.querySelector('[data-app="whatsapp"]').href).endsWith('?guest=1'))), 'the other sort of invite changes the links too');
  await host.tap('#inviteDialog [data-close]');

  // On an Android phone every one of them is there, and Instagram opens itself with the link copied.
  const phone = await join('', { phone: true, url: `${BASE}/r/${c}` });
  await phone.until(J(() => document.querySelector('#joinDialog')?.open && document.querySelector('#joinLine').textContent.includes('You can play, pause and change songs')), 'the invite page');
  if (!accounts) await phone.type('#joinNameInput', 'whoever 7');
  await phone.tap('#joinGo');
  await playing(phone);
  const any = accounts ? await phone.run(J(() => window.__jam.S.room.users.find(u => u.id === window.__jam.socket.id).name)) : 'whoever 7'; // (with accounts, people have the name of theirs)
  check(await host.run(J(n => window.__jam.S.room.users.some(u => u.name === n)), any), 'any name will do, and you’re in');
  const there = await phone.run(J(async () => {
    document.querySelector('#inviteBtn').click();
    await new Promise(r => setTimeout(r, 300));
    const a = document.querySelector('[data-app="instagram"]'); let copied = '';
    navigator.clipboard.writeText = async t => { copied = t; };
    a.addEventListener('click', e => e.preventDefault());
    a.click();
    await new Promise(r => setTimeout(r, 200));
    const out = { href: a.href, copied, said: document.querySelector('#toast').textContent, sms: !!document.querySelector('[data-app="sms"]') };
    document.querySelector('#inviteDialog').close();
    return out;
  }));
  check(there.href.includes('com.instagram.android') && there.copied.endsWith(link) && there.said.includes('paste') && there.sms, 'Instagram opens with the link copied', JSON.stringify(there));

  // Whoever came in with the link may do everything with the music.
  await phone.tap('#playBtn');
  await host.until(J(() => window.__jam.audio.paused && !window.__jam.S.room.playing), 'the friend’s pause');
  check((await host.text('#toast')).includes(`${any} paused the music`), 'a friend pauses for everyone, and the others see who it was');
  await phone.tap('#playBtn');
  await playing(host);
  const before = await host.run(J(() => window.__jam.S.room.media.id));
  await phone.tap('#nextBtn');
  await host.until([id => window.__jam.S.room.media.id !== id, before], 'the next song');
  check(true, 'a friend goes to the next song without a vote');
  await phone.run(J(() => { const s = document.querySelector('#seek'); s.value = 500; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); }));
  await host.until(J(() => window.__jam.audio.currentTime > 10), 'the friend’s jump');
  check(true, 'and moves along the line');
  await playing(phone);
  await phone.tap('#meBtn');
  await phone.until(J(() => window.__jam.audio.paused), 'my own pause');
  await wait(400);
  check(await host.run(J(() => !window.__jam.audio.paused)), 'you can still pause just for yourself');
  // The host can take it back.
  await host.more('Room settings');
  await host.until(J(() => document.querySelector('#settingsDialog').open), 'the settings');
  check(await host.run(J(() => document.querySelector('[data-perm="play"]').checked && !document.querySelector('[name="privacy"]') && window.__jam.S.room.settings.public !== true)), 'that’s how a new room is set, and there’s no way to show it to strangers');
  await host.run(J(() => { document.querySelector('[data-perm="play"]').click(); document.querySelector('#settingsSave').click(); }));
  await phone.until(J(() => document.querySelector('#nextBtn').getAttribute('aria-label').startsWith('Next: vote')), 'the vote again');
  check(true, 'the host can keep the music to themselves');
});

await section('The first seconds, before the program is there', async () => {
  const there = J(list => list.filter(q => { const e = document.querySelector(q), r = e?.getBoundingClientRect(), s = e && getComputedStyle(e); return !(r?.width > 0 && s.visibility === 'visible'); }));
  const omar = await join('', { phone: true, url: 'about:blank' }), styles = await omar.hold(/\/assets\/app\..*\.css$/);
  await omar.send('Page.navigate', { url: `${BASE}/jam` });
  await omar.until(J(() => document.querySelector('body > link')), 'the page');
  check(await omar.run(J(() => getComputedStyle(document.body).backgroundColor === 'rgb(7, 6, 11)' && !document.querySelector('#front'))), 'the page is dark while its styles are on their way, and shows nothing unfinished');
  await styles(); await omar.until(J(() => window.__jam && !document.body.style.background), 'the page');
  if (!accounts) {
    const zoya = await slowly('', `${BASE}/jam`);
    const missing = await zoya.run(there, ['#f-same', '.f-room .f-who', '.f-room .f-you', '#nameInput', '#startBtn', '#codeInput', '#frontPlan']);
    check(!missing.length && !await zoya.run(J(() => window.__jam || !document.querySelector('#startBtn').disabled)), 'a new visitor sees the people, the name field and the button at once', missing.join(' '));
    await zoya.type('#nameInput', 'Zoya');
    check(await zoya.run(J(() => document.querySelector('.f-room .f-you').classList.contains('on') && !document.querySelector('#startBtn').disabled)), 'her light goes on as she types, before the program is there');
    await zoya.tap('#startBtn');
    check(await zoya.run(J(() => document.querySelector('#startBtn').getAttribute('aria-busy') === 'true')), 'a button that’s pressed too early shows that it heard');
    await zoya.go();
    await zoya.until(J(() => window.__jam?.S.roomCode && window.__jam.S.room.users[0].name === 'Zoya'), 'her room');
    check(true, 'and does it as soon as it can, with the name she typed in the meantime');
    const known = await slowly('Priya', `${BASE}/jam`);
    check(await known.run(J(() => document.querySelector('#nameInput').value === 'Priya' && !document.querySelector('#startBtn').disabled && document.querySelector('.f-room .f-you').classList.contains('on'))), 'who’s been here before finds their name written there, and their light on: one tap, and they’re in');
  }

  const { host, code: c } = await room([]), at = J(() => {
    const box = e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }, row = document.querySelector('#joinHall'), all = q => [...row.querySelectorAll(q)].filter(e => e.offsetParent).map(box).sort((a, b) => a[0] - b[0]);
    return { words: ['joinHost', 'joinName', 'joinLine', 'joinGo'].map(id => document.getElementById(id).textContent), places: [...['joinName', 'joinGo'].map(id => box(document.getElementById(id))), ...(all('.places i').length ? all('.places i') : all('.seat, .spare'))], note: document.querySelector('#joinError').textContent };
  });
  const kabir = await slowly('', `${BASE}/r/${c}`, { height: 780 }), first = await kabir.run(at);
  check(first.words[0] === 'Asha invited you to' && first.words[1] === 'Asha’s room' && first.words[2].startsWith('Playing Neon Autorickshaw by Delhi Static. 1 person is listening.') && first.words[3] === 'Join', 'an invite link says whose room it is and what’s playing, in the first picture', first.words.join(' | '));
  await kabir.until(J(() => document.querySelector('#joinCover img')?.naturalWidth > 0 && getComputedStyle(document.querySelector('#joinCover img')).opacity === '1'), 'the cover');
  await kabir.run(J(() => { window.__cover = document.querySelector('#joinCover img'); }));
  check(await kabir.run(J(x => location.pathname + location.search === `/?room=${x}`, c), c), 'with the song’s cover, and an address that a refresh can use');
  if (!accounts) await kabir.type('#joinNameInput', 'Kabir');
  await kabir.go();
  check(accounts || first.note === 'Your name stays in this room. Voice and screen go phone to phone. Nothing is sold.', 'the first time, one line says what becomes of their name', first.note);
  await kabir.until(J(() => document.querySelector('.join .seat:not(.me)') && !document.querySelector('.join .seat.me').classList.contains('dim')), 'the friends’ lights');
  await wait(1200);
  const then = await kabir.run(at), moved = Math.max(...first.places.flatMap((b, i) => b.map((v, k) => (i > 1 && k !== 0 && k !== 2 ? 0 : Math.abs(v - then.places[i][k]))))); // (an outline has no name under it)
  check(then.places.length === 7 && moved <= 2 && then.words.join() === first.words.join(), 'then the lights come on, and nothing moves or says something else', `${moved.toFixed(1)} px`);
  check(await kabir.run(J(() => { const all = [...document.querySelectorAll('#joinCover .pic img')]; return all.length === 1 && all[0] === window.__cover; })), 'the cover stays the very same picture, so it never goes away in between');
  await kabir.tap('#joinGo'); await playing(kabir);
  check(accounts || await host.run(J(() => window.__jam.S.room.users.some(u => u.name === 'Kabir'))), 'the name typed in the meantime is still there');
  const meera = await slowly('Meera', `${BASE}/r/${c}`);
  if (!accounts) check(await meera.run(J(() => document.querySelector('#joinNameInput').offsetParent && document.querySelector('#joinNameInput').value === 'Meera')), 'who’s known finds their name written there already');
  await meera.tap('#joinGo'); await meera.go(); await playing(meera);
  check(true, 'and “Join”, pressed too early, leads in, with music');
});

await section('Pause just for me', async () => {
  const { host, friends: [phone] } = await room(['Priya']);
  await host.run(J(() => window.__jam.socket.emitWithAck('room:settings', { perms: { play: 'hosts' } })));
  await phone.until(J(() => window.__jam.S.room.settings.perms.play === 'hosts' && document.querySelector('#playBtn').dataset.word === 'Just me' && document.querySelector('#meBtn').hidden), 'the rule');
  await wait(600); // (a key that has just turned into another one waits for half a second)
  await phone.tap('#playBtn');
  await phone.until(J(() => window.__jam.audio.paused && !document.querySelector('#notice').hidden), 'my own pause');
  check(await host.run(J(() => !window.__jam.audio.paused)), 'a guest’s pause stops only their own device');
  await host.until(J(() => document.querySelectorAll('#lineFaces .late').length === 1), 'the face left behind');
  check(true, 'their face stays behind on everyone’s line');
  await wait(1500);
  await phone.tap('#noticeActions button');
  await playing(phone); await wait(1500);
  check((await spread([host, phone])) < 80, '“Join back in” returns to the live moment', `${await spread([host, phone])} ms apart`);
  await phone.more('Listening options');
  await phone.tap('#remoteOnly');
  await phone.until(J(() => window.__jam.audio.paused), 'remote mode');
  check(await phone.run(J(() => window.__jam.local.remote)), 'a phone can be a silent remote');
  await phone.tap('#remoteOnly');
  await playing(phone);
  await phone.tap('#sleepChips [data-v="song"]');
  await phone.tap('#listenDialog [data-close]'); await sheetDown(phone);
  await host.tap('#nextBtn');
  await phone.until(J(() => window.__jam.local.stopped === 'me'), 'the sleep timer');
  await playing(host);
  check(await phone.run(J(() => window.__jam.audio.paused)), 'the sleep timer stops one phone, not the room');
  await phone.run(J(() => window.__jam.socket.io.nsps['/'].listeners('hello').forEach(f => f({ version: 'newer' }))));
  await wait(500);
  const shown = J(() => document.querySelector('#toast').classList.contains('show')), was = await phone.run(shown);
  await phone.run(J(() => document.querySelector('#toast').click()));
  const gone = !(await phone.run(shown));
  await wait(300); await phone.tap('#playBtn'); await playing(phone);
  check(was && gone, 'a tap puts a message away');
});

await section('Everyone, and just me', async () => {
  // Two keys that pause, for whoever may. They look different, stand apart, and each does what its word says.
  const { host, friends: [phone] } = await room(['Priya'], { hostPhone: true });
  const [all, me] = await host.run(J(() => ['#playBtn', '#meBtn'].map(q => { const e = document.querySelector(q), r = e.getBoundingClientRect(); return { word: e.dataset.word || e.innerText.trim(), says: e.getAttribute('aria-label'), x: r.x, y: r.y, right: r.right, bottom: r.bottom, w: r.width, h: r.height, filled: getComputedStyle(e).backgroundColor }; })));
  const apart = Math.max(all.y - me.bottom, me.y - all.bottom, all.x - me.right, me.x - all.right);
  check(all.word === 'Everyone' && me.word === 'Just me' && all.says === 'Pause for everyone' && me.says === 'Pause for just me' && all.filled !== me.filled && Math.min(all.w, all.h, me.w, me.h) >= 44 && apart >= 24, 'two keys that pause: “Everyone” and “Just me”, unlike each other and well apart', `${Math.round(apart)} px between them`);
  const clock = () => phone.run(J(() => ({ at: window.__jam.position() * 1000, now: performance.now(), on: window.__jam.S.room.playing && !window.__jam.audio.paused }))), one = await clock();
  await host.tap('#meBtn');
  await host.until(J(() => window.__jam.audio.paused && /Paused just for you/.test(document.querySelector('#noticeText').textContent)), 'my own pause');
  await wait(1500);
  const two = await clock(), ran = Math.abs((two.at - one.at) - (two.now - one.now));
  check(two.on && ran < 60, '“Just me”, pressed by the host, stops one phone. The room’s clock goes on', `${Math.round(ran)} ms off`);
  check(await host.run(J(() => document.querySelector('#playBtn').getAttribute('aria-label') === 'Pause for everyone' && document.querySelector('#meBtn').getAttribute('aria-label') === 'Join back in, just me')), 'meanwhile the big key still is the room’s');
  await host.tap('#meBtn'); await playing(host); await wait(1500);
  const back = await spread([host, phone]);
  check(back < 80, 'the same key leads back to where the others are', `${back} ms apart`);
  await host.tap('#playBtn');
  await phone.until(J(() => window.__jam.audio.paused && !window.__jam.S.room.playing), 'everybody’s pause');
  check(await phone.run(J(() => /Asha paused the music/.test(document.querySelector('#toast').textContent))), '“Everyone” stops them all, and they see who it was', await phone.text('#toast'));
  // A friend starts the music again in the very moment the host's thumb comes down: that tap was meant for "play", not for "pause".
  await host.run(J(() => { const b = document.querySelector('#playBtn'); new MutationObserver((l, o) => { if (b.getAttribute('aria-label') !== 'Pause for everyone') return; o.disconnect(); window.__late = performance.now(); setTimeout(() => b.click(), 120); }).observe(b, { attributes: true, attributeFilter: ['aria-label'] }); }));
  await wait(1700);
  await phone.tap('#playBtn'); await host.until(J(() => window.__late), 'the key turning'); await wait(900);
  check(await host.run(J(() => window.__jam.S.room.playing)), 'a tap that was on its way when the key turned into its opposite does nothing');
});

await section('A phone that’s late', async () => {
  // A speaker that plays everything later than it's asked to, as Bluetooth does: what's heard is behind by window.__slow seconds.
  const slow = "{ const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime'); window.__slow = 0; Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { ...d, get() { const j = window.__jam; return window.__slow && !this.paused && j?.S.room ? Math.max(0, j.position() + j.local.delay / 1000 - window.__slow) : d.get.call(this); } }); }";
  const { host, code: c } = await room([]), phone = await join('Priya', { phone: true, url: `${BASE}/?room=${c}`, before: slow });
  await phone.tap('#joinGo'); await playing(phone);
  const says = p => p.run(J(() => ({ line: document.querySelector('#late').hidden ? '' : document.querySelector('#lateSay').textContent, word: document.querySelector('#syncText').textContent, by: window.__jam.syncInfo().drift })));
  await phone.run(J(() => { window.__slow = 0.13; })); await wait(4200);
  const near = await says(phone);
  check(near.by < -100 && !near.line && !near.word, 'less than 150 ms off, a phone says nothing about it', `${near.by} ms`);
  await phone.run(J(() => { window.__slow = 0.28; }));
  await phone.until(J(() => !document.querySelector('#late').hidden), 'the line', 12000); await wait(300);
  const at = await phone.run(J(() => { const s = document.querySelector('#lateDelay'), r = s.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; return { says: document.querySelector('#lateSay').textContent, free: [-21, 0, 21].every(d => document.elementFromPoint(x, y + d)?.closest('.late-by')), inside: r.left >= 0 && r.right <= innerWidth && r.bottom < innerHeight, wide: document.documentElement.scrollWidth <= innerWidth, video: document.querySelector('#late').getBoundingClientRect().height }; }));
  check(at.says === 'This phone is late' && at.free && at.inside && at.wide, 'more than 150 ms, and one quiet line says so, with the slider already open under it', JSON.stringify(at));
  check(!(await says(host)).line, 'nobody else hears of it');
  const r = await phone.run(J(() => { const s = document.querySelector('#lateDelay').getBoundingClientRect(); return { x: s.x, y: s.y + s.height / 2, w: s.width }; })), m = (type, x, buttons) => phone.send('Input.dispatchMouseEvent', { type, x, y: r.y, button: 'left', buttons, clickCount: 1 });
  await m('mousePressed', r.x + 10, 1); for (let i = 1; i <= 10; i++) { await m('mouseMoved', r.x + 10 + (r.w * 0.7 - 10) * i / 10, 1); await wait(20); } await m('mouseReleased', r.x + r.w * 0.7, 0);
  const slid = await phone.run(J(() => ({ by: window.__jam.local.delay, says: document.querySelector('#lateText').textContent, kept: Number(localStorage.getItem('jam:delay')), room: window.__jam.S.room.playing })));
  check(slid.by >= 230 && slid.by <= 330 && slid.says === `+${slid.by} ms` && slid.kept === slid.by && slid.room, 'a finger slides it back, for this phone only, and it’s remembered', slid.says);
  check(await host.run(J(() => !window.__jam.local.delay && !window.__jam.audio.paused)), 'the room and the other phone go on as before');
  await phone.until(J(() => document.querySelector('#late').hidden), 'the line going', 16000);
  check(true, 'once it’s right the line goes by itself');
  // The line is lost for a moment. The music goes on, and when it's in step again one short word says so.
  await phone.run(J(() => { window.__slow = 0; window.__said = []; const s = document.querySelector('#syncText'); new MutationObserver(() => window.__said.push([s.textContent, performance.now()])).observe(s, { childList: true, characterData: true, subtree: true }); window.__jam.socket.io.engine.close(); }));
  await phone.until(J(() => window.__said.some(([t], i, a) => t === 'Caught up' && a[i + 1])), '“Caught up”', 15000);
  const word = await phone.run(J(() => { const i = window.__said.findIndex(([t]) => t === 'Caught up'); return { for: Math.round(window.__said[i + 1][1] - window.__said[i][1]), then: window.__said[i + 1][0], paused: window.__jam.audio.paused, asks: document.querySelector('#notice').hidden }; }));
  // Alone there's nobody to be late for.
  await host.run(J(() => { window.__jam.socket.emit('room:leave', {}); })); await phone.until(J(() => window.__jam.S.room.users.length === 1), 'being alone');
  await phone.run(J(() => { window.__slow = 0.28; })); await wait(5000);
  const lone = await says(phone); await phone.run(J(() => { window.__slow = 0; }));
  check(lone.by < -200 && !lone.line && !lone.word, 'somebody who listens alone isn’t told that they’re late', `${lone.by} ms`);
  check(word.for >= 400 && word.for <= 900 && word.then === '' && !word.paused && word.asks, 'after a lost connection the sound is back without a tap, and “Caught up” stands there for half a second', `${word.for} ms`);
});

await section('The cover and everybody’s light', async () => {
  // The look is made of ordinary parts of a page: no graphics chip, on no phone.
  const asked = "{ const get = HTMLCanvasElement.prototype.getContext; window.__gl = 0; HTMLCanvasElement.prototype.getContext = function (kind, ...a) { if (/webgl|webgpu/.test(kind)) window.__gl++; return get.call(this, kind, ...a); }; }";
  const { host, code: c } = await room([], { hostPhone: true });
  const phone = await join('Priya', { face: '💜', phone: true, url: `${BASE}/?room=${c}`, before: asked }), laptop = await join('Kabir', { face: '💚', url: `${BASE}/?room=${c}`, before: asked });
  for (const p of [phone, laptop]) { await p.tap('#joinGo'); await playing(p); }
  for (const p of [host, phone, laptop]) await p.until(J(() => window.__jam.hall().light.includes('cover-4')), `${p.name}: the light of the cover`);
  check(await phone.run(J(() => { const r = [...document.querySelectorAll('#scene .wash.on')].at(-1).getBoundingClientRect(); return r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight; })), 'the song’s cover lights the whole room, from edge to edge');
  const lights = p => p.run(J(() => [...document.querySelectorAll('#row .seat')].map(b => ({ pid: b.dataset.pid, name: b.querySelector('.who').textContent, light: b.style.getPropertyValue('--c').trim().toLowerCase(), me: b.classList.contains('me'), x: b.offsetLeft + b.offsetWidth / 2, wide: b.offsetWidth, high: b.querySelector('.tube').offsetHeight, hall: b.parentElement.clientWidth }))));
  const mine = await lights(phone), theirs = await lights(host), me = mine.find(b => b.me);
  check(mine.length === 3 && new Set(mine.map(b => b.light)).size === 3 && me.name === 'You' && mine.every(b => b.wide >= 44 && b.high >= 120), 'three people, three lights, each in a colour of their own', mine.map(b => `${b.name} ${b.light} ${b.wide} wide`).join(', '));
  check(me.light === '#f3e7cf' && Math.abs(me.x - me.hall / 2) < 2 && theirs.find(b => b.pid === me.pid).light === '#9b5cff', 'on your own phone you stand in the middle, in white; your friends see you in the light you picked', `${me.light}, and ${theirs.find(b => b.pid === me.pid).light} for the others`);
  // How far somebody's light is from where the song is, on that phone: its bar begins with the song, and each is 40 ms after the one before.
  const steps = p => p.run(J(() => {
    const at = window.__jam.position() * 1000, now = performance.now(), row = [...document.querySelectorAll('#row .seat, #row .spare')].sort((a, b) => a.offsetLeft - b.offsetLeft);
    return row.map((s, i) => [s.querySelector('.tube').getAnimations().find(a => a.effect.getTiming().iterations === Infinity), i]).filter(([a]) => a?.playState === 'running').map(([a, i]) => { const round = a.effect.getTiming().duration, by = (((now - a.startTime + i * 40 - at) % round) + round) % round, biggest = Math.max(...a.effect.getKeyframes().map(k => Number(/scale\((.+)\)/.exec(k.transform)[1]))); return { round, biggest, off: Math.round(Math.min(by, round - by)) }; });
  }));
  const moved = (await Promise.all([host, phone, laptop].map(steps))).flat();
  check(moved.length === 9 && moved.every(d => Math.abs(d.round - 240000 / 104) < 1 && d.biggest === 1.035 && d.off < 80), 'they move on the song’s own kick, on every phone at the same moment', `${moved.map(d => d.off).join(', ')} ms off`);
  // Whatever moves all the time costs battery for as long as the music plays.
  const large = p => p.run(J(() => document.getAnimations().filter(a => a.playState === 'running' && a.effect.getTiming().iterations === Infinity).map(a => a.effect.target).filter(t => { const r = t.getBoundingClientRect(); return r.width * r.height > (innerWidth * innerHeight) / 5; }).map(t => t.className || t.tagName).join()));
  const heavy = (await Promise.all([phone, laptop].map(large))).filter(Boolean).join();
  check(!heavy, 'nothing large moves all the time: a phone has to draw only the lights', heavy);
  await host.tap('#playBtn');
  await phone.until(J(() => ![...document.querySelectorAll('#row .tube')].some(d => d.getAnimations()[0]?.playState === 'running')), 'the lights standing still');
  await host.tap('#playBtn'); await playing(phone);
  check(true, 'and stand still when the music does');
  await phone.react('🔥');
  await host.until(J(() => window.__jam.hall().effects.includes('fire') || window.__jam.hall().bits > 0), 'the flames');
  check(true, 'a friend’s flames burn on everybody’s screen');
  await laptop.react('😂');
  await phone.until(J(() => { const b = [...document.querySelectorAll('#row .seat')].find(x => x.textContent.includes('Kabir')).getBoundingClientRect(), e = [...document.querySelectorAll('#says .pop')].find(x => x.textContent === '😂')?.getBoundingClientRect(); return e && Math.abs(e.x + e.width / 2 - b.x - b.width / 2) < 12; }), 'the laugh');
  check(true, 'and a laugh stands over whoever sent it');
  // The whole cover, for whoever taps the small one. A swipe over it changes the song.
  await host.tap('#sleeveBtn');
  await host.until(J(() => window.__jam.hall().hanging.includes('cover-4') && document.querySelector('#stageCover img')?.naturalWidth > 0), 'the whole cover');
  check(await host.run(J(() => { const r = document.querySelector('#stageCover .pic > *').getBoundingClientRect(); return r.width > innerWidth * 0.75 && Math.abs(r.width - r.height) < 2 && r.left >= 0 && r.right <= innerWidth && !document.querySelector('#row .seat').offsetParent; })), 'a tap on the small cover shows all of it, where the people stood');
  const swipe = async (p, part) => {
    const r = await p.run(J(() => { const b = document.querySelector('#wallBtn').getBoundingClientRect(); return { x: b.x + b.width * 0.6, y: b.y + b.height / 3, w: b.width }; })), m = (type, x, buttons) => p.send('Input.dispatchMouseEvent', { type, x, y: r.y, button: 'left', buttons, clickCount: 1 });
    await m('mousePressed', r.x, 1); for (let i = 1; i <= 8; i++) { await m('mouseMoved', r.x + (r.w * part * i) / 8, 1); await wait(20); } await m('mouseReleased', r.x + r.w * part, 0);
  };
  await swipe(host, -0.12); await wait(500);
  check((await host.text('#nowTitle')) === 'Neon Autorickshaw', 'a small nudge changes nothing');
  await swipe(host, -0.45);
  await phone.until(J(() => window.__jam.plan().item.title === 'Copper Wire' && window.__jam.hall().light.includes('cover-9')), 'the next song');
  await host.until(J(() => window.__jam.hall().hanging.includes('cover-9')), 'its cover');
  check(true, 'a swipe over the cover brings the next song, for everyone');
  await host.tap('#wallBtn');
  await host.until(J(() => document.querySelectorAll('#row .seat').length === 3 && document.querySelector('#row .seat').offsetParent), 'the people');
  check(true, 'and one tap on it brings the people back');
  await add(host, [{ src: 'youtube', ref: 'FAKEVIDEO00' }], 'now');
  await phone.until(J(() => window.__jam.deck() === 'youtube' && document.querySelector('.fake-youtube')), 'the video');
  await host.run(J(() => window.__jam.socket.emit('chat:send', { text: 'nothing may lie over the video, not even this long remark of mine', cid: 'x1' }))); await wait(900);
  check(await phone.run(J(() => { const r = document.querySelector('.fake-youtube').getBoundingClientRect(); return [0.02, 0.25, 0.5, 0.75, 0.98].every(x => [0.02, 0.5, 0.985].every(y => document.elementFromPoint(r.x + r.width * x, r.y + r.height * y)?.closest('.fake-youtube'))); })), 'friends and their words stand below a video, never over it');
  check((await Promise.all([phone, laptop].map(p => p.run(J(() => window.__gl))))).join() === '0,0', 'and no graphics chip was asked for anything');
  // Somebody whose phone is set to less motion.
  await phone.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await phone.run(J(() => { window.__little = 0; document.addEventListener('transitionrun', () => window.__little++, true); }));
  await add(host, song(4), 'now'); await playing(phone); await wait(1200);
  check((await steps(phone)).length === 0 && (await steps(laptop)).length === 3, 'whoever asked for less motion sees the lights standing still');
  check(await phone.run(J(() => [...document.querySelectorAll('#row .seat:not(.dim) .shade')].every(s => getComputedStyle(s).opacity === '0') && [...document.querySelectorAll('#row .seat')].every(s => s.offsetWidth >= 44))), 'in their strongest moment, and in the same places');
  const little = await phone.run(J(() => window.__little));
  check(little < 200, 'and there a new song starts no tiny movements in every corner of the page', `${little}`);
});

await section('The page rests while the lights move', async () => {
  // Chrome can move the lights without waking the page. One thing too many in it (a link that was seen once, a picture that waits to
  // come into view, two movements pulling at the same part), and it wakes everything 60 times a second for as long as the music plays:
  // a phone's battery pays for that. (See "At rest" in ARCHITECTURE.md.)
  const { host, friends: [guest] } = await room(['Ravi'], { hostPhone: true });
  const woken = async p => { const n = async () => (await p.send('Performance.getMetrics')).metrics.find(m => m.name === 'RecalcStyleCount').value, from = await n(); await wait(1000); return await n() - from; };
  const seen = p => p.run(J(() => [...document.querySelectorAll('a[href], video, iframe, [loading=lazy]')].filter(e => e.checkVisibility({ visibilityProperty: true })).map(e => `${e.localName} ${e.className || e.id || e.textContent.slice(0, 20)}`).join(', ') || 'no link in sight'));
  const rests = async (p, what) => { await p.send('Performance.enable'); let n = 99; for (let i = 0; i < 8 && n > 30; i++) n = await woken(p); check(n <= 30, what, `woken ${n} times in a second${n > 30 ? `, with ${await seen(p)}` : ''}`); if (n > 30 && process.env.SHOTS) await p.shot(`${process.env.SHOTS}/awake-${Date.now() % 1e6}.png`); };
  const moving = p => p.run(J(() => [...document.querySelectorAll('#row .tube')].filter(t => t.getAnimations()[0]?.playState === 'running').length));
  // Every movement that's begun from here on, also on things that aren't in the page any more.
  await host.run(J(() => { const real = Element.prototype.animate; window.__all = []; Element.prototype.animate = function (...a) { const x = real.apply(this, a); window.__all.push(x); return x; }; }));
  const lost = () => host.run(J(() => window.__all.filter(a => a.playState === 'running' && a.effect.getTiming().iterations === Infinity && !a.effect.target.getClientRects().length).map(a => a.effect.target.className).join()));
  await rests(guest, 'somebody who came by a link: the lights move, the page rests');
  await rests(host, 'and whoever came from the first screen');
  check(await moving(guest) === 2 && await moving(host) === 2, 'with both lights moving on both phones');
  await host.react('🔥'); await wait(2500);
  await rests(host, 'again after a flame');
  await guest.run(J(() => window.__jam.socket.emit('chat:send', { text: 'look at https://example.com', cid: 'link1' })));
  await host.tab('chat'); await host.until(J(() => document.querySelector('#messages a[href]')?.getClientRects().length), 'a link in the chat'); await sheetDown(host);
  await rests(host, 'again after the chat, with a link in it');
  await host.tab('chat'); await host.until(J(() => document.querySelector('#messages a')?.checkVisibility({ visibilityProperty: true })), 'the chat once more');
  check((await host.run(J(() => document.querySelector('#messages a').href))) === 'https://example.com/', 'and the link leads where it should when the chat is open again'); await sheetDown(host);
  await menu(host, 'Dance floor'); await host.until(J(() => document.querySelectorAll('.dancer').length === 2), 'the dance floor'); await wait(600);
  await rests(host, 'on the dance floor as well');
  await host.tap('#floorClose'); await wait(900);
  await menu(host, 'Big screen'); await host.until(J(() => document.body.classList.contains('big-on')), 'the big screen'); await wait(600); await host.tap('#bigClose'); await wait(900);
  await menu(host, 'Loud mode'); await host.until(J(() => document.body.classList.contains('loud-on')), 'loud mode'); await wait(600); await host.tap('#loudClose'); await wait(900);
  await rests(host, 'and once they’re closed');
  const left = await lost();
  check(!left, 'nothing goes on moving that nobody can see', left);
});

await section('Chat', async () => {
  const { host, friends: [phone] } = await room(['Priya'], { songs: [] });
  await host.tab('chat');
  await host.type('#chatInput', '@Priya what shall we play?');
  await host.key('Enter');
  await phone.until(J(() => document.querySelector('#chatCount').textContent === '1'), 'an unread count');
  const over = await phone.run(J(() => { const p = document.querySelector('#says p'), b = [...document.querySelectorAll('#row .seat')].find(x => x.textContent.includes('Asha')), r = p?.getBoundingClientRect(), s = b.getBoundingClientRect(); return { text: p?.textContent || '', above: !!r && r.left < s.x + s.width / 2 && r.right > s.x + s.width / 2, clear: !!r && r.top >= document.querySelector('#roomId').getBoundingClientRect().bottom, inside: !!r && r.left >= 0 && r.right <= innerWidth }; }));
  check(over.text.includes('what shall we play') && over.above && over.clear && over.inside && (await phone.text('#chatKey')) === '1', 'what somebody writes stands over their light, below the room’s name, and the chat key counts it', JSON.stringify(over));
  await phone.tab('chat');
  await phone.until(J(() => document.body.classList.contains('sheet')), 'the sheet');
  await phone.until(J(() => !document.querySelector('#says p')), 'the bubble going', 12000);
  await host.type('#chatInput', 'and after that?'); await host.key('Enter');
  await phone.until(J(() => [...document.querySelectorAll('.m-text')].some(m => m.textContent === 'and after that?')), 'the next message');
  check(!(await phone.run(J(() => document.querySelector('#says p')))), 'while the chat is open nothing is said a second time behind it');
  check(await phone.run(J(() => document.querySelector('.msg.tome') !== null && document.querySelector('#chatCount').textContent === '')), 'mentions stand out, and opening the chat clears the count');
  await phone.type('#chatInput', 'something slow');
  await host.until(J(() => document.querySelector('#typing').textContent === 'Priya is typing…'), 'typing');
  check(true, 'you can see who is typing');
  await phone.tap('#chatSend');
  await host.until(J(() => [...document.querySelectorAll('.m-text')].some(m => m.textContent === 'something slow')), 'the answer');
  await host.run(J(() => [...document.querySelectorAll('.msg')].pop().querySelector('.m-tools button').click()));
  await phone.until(J(() => document.querySelector('.m-reacts button')?.textContent.includes('1')), 'a reaction');
  check(true, 'reactions on messages arrive');
  await phone.run(J(() => { window.__jam.socket.io.engine.close(); }));
  await phone.type('#chatInput', 'sent while offline'); await phone.key('Enter');
  await host.until(J(() => [...document.querySelectorAll('.m-text')].filter(m => m.textContent === 'sent while offline').length === 1), 'the message after reconnecting', 12000);
  check(true, 'a message written while offline arrives once, after reconnecting');
  const xss = '<img src=x onerror=window.hacked=1><script>window.hacked=1</script>';
  await phone.type('#chatInput', xss); await phone.key('Enter');
  await host.until(J(() => [...document.querySelectorAll('.m-text')].some(m => m.textContent.startsWith('<img'))), 'the odd message');
  check(!(await host.run(J(() => window.hacked))), 'code in messages is shown as text, never run');
  // On a laptop the chat opens beside the lights: the words that stand over them move along.
  await sheetDown(host); await sheetDown(phone);
  await phone.tab('chat'); await phone.type('#chatInput', 'a long line about the song that is on right now'); await phone.key('Enter');
  await host.until(J(() => document.querySelector('#says p')), 'their words over their light');
  const edge = J(() => { const p = document.querySelector('#says p')?.getBoundingClientRect(), b = document.querySelector('#says').getBoundingClientRect(), l = [...document.querySelectorAll('#row .seat')].find(x => x.textContent.includes('Priya')).getBoundingClientRect(); return p && { left: Math.round(p.left - b.left), right: Math.round(b.right - p.right), off: Math.round(Math.abs(p.left + p.width / 2 - l.left - l.width / 2)), stage: Math.round(b.width) }; }), before = await host.run(edge);
  await host.tap('#chatBtn'); await host.until([w => document.querySelector('#says').clientWidth < w - 200, before.stage], 'the chat beside them'); await wait(60);
  const after = await host.run(edge);
  check(after && [before, after].every(x => x.left >= 0 && x.right >= 0 && x.off < 4), 'when the chat opens beside the lights, words over them move along and stay whole', JSON.stringify([before, after]));
});

await section('Pins on the line', async () => {
  const { host, friends: [phone] } = await room(['Priya']);
  const pins = p => p.run(J(() => [...document.querySelectorAll('.pin')].map(x => [x.textContent, Number(x.style.getPropertyValue('--at')), x.classList.contains('said')])));
  await host.run(J(() => window.__jam.socket.emitWithAck('player:seek', { position: 8 })));
  await wait(900);
  await phone.react('🔥');
  await host.until(J(() => document.querySelector('.pin')), 'the pin on the host’s line');
  const [first] = await pins(host);
  const sec = first[1] * 28; // Slow Rain lasts 28 s
  check(first[0] === '🔥' && sec > 8.2 && sec < 11, 'a tap on 🔥 leaves a mark at that second, for everyone', `at ${sec.toFixed(1)} s`);
  // A remark: the second is held while they type.
  await phone.tab('chat');
  await phone.tap('#pinBtn');
  const held = await phone.text('#pinAt');
  await wait(1500);
  await phone.type('#chatInput', 'this bit!'); await phone.tap('#chatSend');
  await host.until(J(() => document.querySelector('.pin.said')), 'the remark on the line');
  check((await host.run(J(() => document.querySelector('.m-at')?.textContent))) === held, 'a remark is pinned to the second it was started, and shows its time in the chat', held);
  check(await phone.run(J(() => document.querySelector('#pinBar').hidden)), 'the next message is an ordinary one again');
  // Going back: the remark is read out on the line as the song passes it.
  await wait(3000);
  await host.tab('chat'); await host.tap('.m-at');
  await phone.until(J(() => !document.querySelector('#remark').hidden && document.querySelector('#remarkText').textContent === 'You: this bit!'), 'the remark, when the song gets there', 6000);
  await host.until(J(() => document.querySelector('#remarkText').textContent === 'Priya: this bit!'), 'the remark for the host');
  check(true, 'when the song comes back to it, everyone sees who said what');
  if (process.env.SHOTS) { await host.shot(`${process.env.SHOTS}/pins-laptop.png`); await phone.run(J(() => history.back())); await wait(700); await phone.shot(`${process.env.SHOTS}/pins-phone.png`); }
});

await section('Group picks', async () => {
  // (Her room begins with a song she likes. That one has been heard then, so two of everything.)
  const { host, friends: [phone, laptop] } = await room(['Priya', 'Kabir'], { likes: { Asha: [0, 3, 1, 6], Priya: [0, 3, 7], Kabir: [2] } });
  const picks = p => p.run(J(() => [...document.querySelectorAll('#picksList .song')].map(x => [x.querySelector('b').textContent, x.querySelector('.why').textContent])));
  await host.tab('queue');
  await host.until(J(() => !document.querySelector('#picksJoin').hidden), 'the offer');
  check((await picks(host)).length === 0, 'nobody’s likes are used before they say so');
  await host.tap('#picksJoin');
  await phone.tab('queue');
  await phone.until(J(() => document.querySelector('#picksText').textContent.startsWith('Asha added some likes')), 'the news');
  await phone.tap('#picksJoin');
  await host.until(J(() => document.querySelector('#picksList .why')?.textContent === 'Liked by you and Priya'), 'a song both like', 15000);
  const forHost = await picks(host);
  check(['Slow Rain', 'Paper Kites'].includes(forHost[0][0]), 'the song two of them like comes first, with the reason', forHost.map(x => x.join(': ')).join(' | '));
  const both = forHost.filter(x => x[1] === 'Liked by you and Priya').length, next = forHost[both];
  check((next[0] === 'Night Bus Home' && next[1] === 'Liked by you, and Priya likes the artist') || (next[0] === 'Monsoon Math' && next[1] === 'Liked by Priya, and you like the artist'), 'then artists they share');
  check(!forHost.some(x => x[0] === 'Marigold'), 'Kabir hasn’t added his likes, so they stay his');
  if (process.env.SHOTS) { await host.shot(`${process.env.SHOTS}/picks-laptop.png`); await phone.shot(`${process.env.SHOTS}/picks-phone.png`); }
  await host.tap('#picksMix');
  await phone.until(J(() => window.__jam.S.room.queue.some(q => ['Slow Rain', 'Paper Kites'].includes(q.title))), 'the mix in the queue');
  const queue = await phone.run(J(() => window.__jam.S.room.queue.map(q => q.title)));
  check(queue.length >= 4 && new Set(queue).size === queue.length, '“Mix us” fills the queue with songs from everyone who joined in', queue.join(', '));
  // Remembered for the next room, and one switch turns it off again.
  await phone.run(J(() => history.back())); await wait(600);
  await menu(phone, 'Settings');
  await phone.until(J(() => document.querySelector('#prefTaste').checked), 'the switch');
  await phone.run(J(() => document.querySelector('#prefTaste').click()));
  await laptop.until(J(() => new Promise(r => window.__jam.socket.emit('taste:picks', { for: String(Math.random()) }, x => r(x.shared.length === 1)))), 'Priya’s likes to go');
  check(true, 'one switch in Settings takes your likes out again');
});

await section('Queue', async () => {
  const { host, friends: [phone] } = await room(['Priya'], { songs: [song(4)] });
  await phone.tap('#addBtn');
  await phone.type('#searchInput', 'mira');
  await phone.until(J(() => document.querySelectorAll('#searchResults .song').length >= 2), 'results');
  await phone.tap('#searchResults .song .acts .icon:not([hidden])');
  await host.until(J(() => window.__jam.S.room.queue.length === 1), 'the added song');
  check(await host.run(J(() => window.__jam.S.room.queue[0].by === 'Priya')), 'a guest finds a song and adds it');
  await phone.tap('#searchResults .song:nth-child(2) .hit');
  await host.until(J(() => window.__jam.S.room.queue.length === 2), 'the second song');
  check(await host.run(J(() => window.__jam.plan().item.title === 'Neon Autorickshaw')), 'with friends listening, a tap queues instead of cutting the song off');
  await add(host, [song(7), song(8)]);
  await host.tab('queue');
  await host.until(J(() => document.querySelectorAll('#queueList li').length === 4), 'four songs');
  const before = await host.run(J(() => [...document.querySelectorAll('#queueList b')].map(b => b.textContent)));
  const h = await host.run(J(() => document.querySelector('#queueList li').offsetHeight));
  await host.drag('#queueList li:last-child .handle', -h * 3 - 4);
  await phone.until(J(() => window.__jam.S.room.queue[0].title === 'Second Floor'), 'the new order');
  check(true, 'dragging a song up reorders it for everyone', `${before.join(', ')}`);
  await phone.run(J(() => window.__jam.go('room')));
  await phone.tab('queue');
  await phone.tap('#queueList li:last-child .vote');
  await host.until(J(() => window.__jam.S.room.queue.find(q => q.votes === 1)), 'the vote');
  check(await host.run(J(() => window.__jam.S.room.queue[0].votes === 1)), 'votes move a song up');
  await host.tap('#queueList li .acts .icon');
  await host.run(J(() => [...document.querySelectorAll('.menu button')].find(b => b.textContent === 'Remove').click()));
  await phone.until(J(() => window.__jam.S.room.queue.length === 3), 'the removal');
  await host.tap('#toast button');
  await phone.until(J(() => window.__jam.S.room.queue.length === 4), 'undo');
  check(true, 'removing a song can be undone');
  // The list is drawn anew just between pressing and letting go: the press counts, and only for the song that was pressed.
  const spot = p => p.run(J(() => { const r = document.querySelector('#queueList li:nth-child(2) .vote').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
  const votes = p => p.run(J(() => window.__jam.S.room.queue.filter(q => q.votes).map(q => `${q.title} ${q.votes}`).sort().join(', ')));
  const mouse = async type => host.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }), at = await spot(host), was = await votes(host), wanted = await host.run(J(() => window.__jam.S.room.queue[1].title));
  await mouse('mousePressed');
  await add(phone, song(9));
  await host.until(J(() => document.querySelectorAll('#queueList li').length === 5), 'a new song under the mouse');
  await mouse('mouseReleased');
  const voted = await host.until(J(() => window.__jam.S.room.queue.filter(q => q.voters.includes(window.__jam.S.myPid)).map(q => q.title).join()), 'the vote', 4000).catch(() => '');
  check(voted === wanted, 'a press counts even if the list changes under it', `${was} -> ${await votes(host)}`);
  const finger = await spot(phone), all = await votes(phone);
  await phone.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
  await host.run(J(() => window.__jam.socket.emitWithAck('queue:remove', { id: window.__jam.S.room.queue[0].id })));
  await phone.until(J(() => document.querySelectorAll('#queueList li').length === 4), 'one song less');
  const left = await votes(phone);
  await phone.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await wait(700);
  check((await votes(phone)) === left, 'and never for another song that moved there', `${all} -> ${left} -> ${await votes(phone)}`);
});

await section('YouTube, last in the search', async () => {
  const { host, friends: [phone] } = await room(['Priya'], { songs: [song(4)] });
  await phone.tap('#addBtn');
  await phone.type('#searchInput', 'pasoori'); // no Enter: it looks by itself once she stops typing
  const found = J(() => [...document.querySelectorAll('#searchResults section')].map(x => ({ name: x.querySelector('h2').textContent, says: x.querySelector('.plays')?.textContent, songs: [...x.querySelectorAll('.song')].map(s => ({ title: s.querySelector('b').textContent, screen: s.querySelector('.tag.needs-screen')?.textContent || '', locked: !!s.querySelector('.tag.lock') })) })));
  await phone.until(J(() => [...document.querySelectorAll('#searchResults .song b')].some(b => b.textContent.startsWith('Pasoori'))), 'the video in the results');
  const only = await phone.run(found);
  check(only.length === 1 && only[0].name === 'YouTube' && only[0].songs[0].title.startsWith('Pasoori') && (await phone.text('#searchResults')).startsWith('Audius and the radio have nothing for “pasoori”.'), 'a song only YouTube has is found too, and the page says first that Audius doesn’t have it', only.map(x => x.name).join());
  check(only[0].songs.every(x => x.screen === 'Screen on' && !x.locked) && only[0].says === 'Plays only while the screen is on', 'every one of them wears “Screen on” before anybody adds it');
  check(await phone.run(J(() => !document.querySelector('#searchResults a[href*="youtube.com/results"]'))), 'and nobody is sent to YouTube to copy a link');
  await phone.tap('#searchResults section:first-of-type .song .acts .icon');
  await host.until(J(() => window.__jam.S.room.queue.some(q => q.src === 'youtube' && q.title.startsWith('Pasoori'))), 'the video in the queue');
  await host.tab('queue');
  check(await host.run(J(() => [...document.querySelectorAll('#queueList li')].find(x => x.textContent.includes('Pasoori')).querySelector('.tag.needs-screen')?.textContent === 'Screen on')), 'one tap adds it to the room, and it wears the tag there as well');
  await phone.type('#searchInput', 'a'); await wait(200); await phone.type('#searchInput', 'delhi'); // (all three have something with this word)
  await phone.until(J(() => [...document.querySelectorAll('#searchResults section')].at(-1)?.querySelector('h2').textContent === 'YouTube' && document.querySelectorAll('#searchResults section').length === 3 && document.querySelector('#searchResults section:last-of-type .song')), 'all of it');
  const all = await phone.run(found), order = all.map(x => x.name);
  check(order.join() === 'Songs,Radio,YouTube' && all.filter(x => x.name !== 'YouTube').every(x => x.songs.every(s => s.locked && !s.screen)), 'songs on Audius come first, then the radio: they play with the phone locked. YouTube is last', order.join(', '));
});

await section('A Pocket room', async () => {
  const { host, friends: [phone] } = await room(['Priya'], { hostPhone: true, songs: [song(4)] });
  await add(phone, [{ src: 'youtube', ref: 'FAKEVIDEO00' }, song(9), { src: 'youtube', ref: 'FAKEVIDEO01' }]);
  await host.until(J(() => window.__jam.S.room.queue.length === 3), 'three songs waiting');
  await host.more('Room settings');
  await host.tap('#setPocket'); await host.tap('#settingsSave');
  await phone.until(J(() => window.__jam.S.room.settings.source === 'audio' && window.__jam.S.room.queue.length === 1), 'the videos going');
  check((await host.text('#toast')) === 'Room settings saved. 2 YouTube videos are out of the queue: they need the screen on.', 'one switch makes it a Pocket room: the videos leave the queue, and the host reads why', await host.text('#toast'));
  check(await phone.run(J(() => window.__jam.S.room.queue[0].title === 'Copper Wire' && !window.__jam.audio.paused)), 'the other songs stay, and the music goes on');
  await phone.tap('#addBtn');
  check(await phone.run(J(() => document.querySelector('#searchKinds [data-kind="videos"]').hidden)), 'there’s no “YouTube” to choose in the search');
  await phone.type('#searchInput', 'pasoori');
  await phone.until(J(() => document.querySelector('#searchResults').textContent.includes('This is a Pocket room')), 'the reason');
  check(!(await phone.run(J(() => document.querySelector('#searchResults .song')))), 'a search finds no videos there, and says why', await phone.text('#searchResults .muted:last-child'));
  await phone.type('#searchInput', 'https://youtu.be/FAKEVIDEO04');
  await phone.until(J(() => document.querySelector('.linkcard')), 'the card');
  check((await phone.text('.linkcard')).includes('only songs that play with the phone locked') && !(await phone.run(J(() => document.querySelector('.linkcard .btn.primary')))), 'a pasted YouTube link is refused, with the reason', await phone.text('.linkcard'));
  const r = await add(phone, { src: 'youtube', ref: 'FAKEVIDEO04' }, 'now');
  check(!r.ok && r.reason === 'pocket' && await phone.run(J(() => window.__jam.S.room.media.title === 'Neon Autorickshaw')), 'and the server refuses it too, whoever asks');
});

await section('Playlists from Spotify', async () => {
  const p = await join('Asha', { phone: true });
  const track = (trackName, artistName) => ({ track: { trackName, artistName, albumName: 'x', trackUri: 'spotify:track:4cOdK2wGLETKBW3PvgPWqT' }, episode: null, localTrack: null });
  const lists = { playlists: [
    { name: 'Road trip 🚗', items: [track('Night Bus Home', 'Kavi Rao'), track('A Song Nobody Has', 'No One'), track('Pasoori', 'Test Channel'), track('Marigold', 'The Terrace'), track('Paper Kites', 'Anaya Sen')] },
    { name: 'हिन्दी गाने', items: [track('Tum Hi Ho', 'Arijit Singh')] },
  ] };
  const drop = J((name, text) => { const dt = new DataTransfer(); dt.items.add(new File([text], name, { type: 'application/json' })); for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })); });
  await p.painted();
  await p.run(drop, 'Playlist1.json', JSON.stringify(lists));
  await p.until(J(() => document.querySelector('#bringDialog').open && document.querySelectorAll('#bringLists li').length === 2), 'the playlists in the file');
  check((await p.run(J(() => [...document.querySelectorAll('#bringLists b')].map(b => b.textContent).join('|')))) === 'Road trip 🚗|हिन्दी गाने', 'a file dropped anywhere shows its playlists, with their own names');
  check((await p.text('#bringWhere')).startsWith('Names, artists and order come from Spotify, and nothing else.'), 'and says what comes from Spotify, and what doesn’t', await p.text('#bringWhere'));
  await p.tap('#bringKeep');
  await p.until(J(() => document.body.dataset.view === 'library' && document.querySelector('#libBody').innerText.includes('Road trip 🚗')), 'the library');
  check((await p.text('#libBody')).includes('5 songs, from Spotify'), 'they’re in the library just as they were');
  const open = () => p.run(J(() => [...document.querySelectorAll('#libBody .rows li')].find(x => x.textContent.includes('Road trip')).querySelector('.hit').click()));
  await open();
  await p.until(J(() => document.querySelector('#libTitle').textContent === 'Road trip 🚗'), 'the list');
  const names = () => p.run(J(() => [...document.querySelectorAll('#libBody .song b')].map(b => b.textContent).join('|')));
  check((await names()) === 'Night Bus Home|A Song Nobody Has|Pasoori|Marigold|Paper Kites', 'every song, in its order');
  await p.run(J(() => { window.opened = []; window.open = url => { window.opened.push(url); return null; }; document.addEventListener('click', e => { const a = e.target.closest?.('a[target=_blank]'); if (a) { e.preventDefault(); window.opened.push(a.href); } }); }));
  // Each name is looked up on Audius while it's in view, and nowhere else.
  const row = name => p.run(J(n => { const li = [...document.querySelectorAll('#libBody .song')].find(x => x.querySelector('b').textContent === n); return { tag: li.querySelector('.match')?.textContent.trim() || '', lock: !!li.querySelector('.tag.lock'), keys: [...li.querySelectorAll('.word-key')].map(k => k.textContent).join(), spotify: li.querySelector('a.word-key')?.href, line: li.querySelector('.why')?.textContent || '' }; }), name);
  await p.until(J(() => document.querySelectorAll('#libBody .tag.none').length === 2 && document.querySelectorAll('#libBody .tag.lock').length === 3), 'every row’s answer', 15000);
  const [has, hasnt, video] = [await row('Night Bus Home'), await row('A Song Nobody Has'), await row('Pasoori')];
  check(has.lock && hasnt.tag === 'No match' && video.tag === 'No match', 'a song Audius has is ready; one it doesn’t have says “No match”, also when YouTube has it');
  check([has, hasnt, video].every(x => x.keys === 'Swap,Open in Spotify' && x.spotify === 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT'), 'every row has its way out: “Swap”, and “Open in Spotify” for whoever brought it');
  check((await p.text('#libSay')).endsWith('2 songs have no match so far.'), 'the list says how many', await p.text('#libSay'));
  await p.tap('#libBody .lib-acts .btn.primary');
  await playing(p);
  check((await p.text('#nowTitle')) === 'Night Bus Home', '“Play” starts a room with the first one, found on Audius');
  await p.until(J(() => window.__jam.S.room.queue.map(q => q.title).join('|') === 'Marigold|Paper Kites'), 'the others following');
  check(await p.run(J(() => !window.__jam.S.room.queue.some(q => q.src !== 'audius'))), 'the others follow by themselves, and none of them goes to YouTube or Spotify');
  await p.until(J(() => document.querySelector('#toast').textContent.includes('no match')), 'word about the others');
  check((await p.text('#toast')) === '“A Song Nobody Has” and “Pasoori” have no match, so they were left out.', 'it says which ones were left out', await p.text('#toast'));
  // A wrong match, while it plays: one key, and the next candidates.
  await p.run(J(() => window.__jam.go('room')));
  await p.tap('#nowTag .word');
  await p.until(J(() => document.querySelector('#swapDialog').open && document.querySelectorAll('#swapList .song .hit').length > 0), 'the candidates');
  check((await p.text('#swapTitle')) === 'Swap “Night Bus Home”' && (await p.text('#swapNote')).startsWith('Now it plays “Night Bus Home” by Kavi Rao.'), '“Swap”, next to the song, says what plays now and shows what else it could be', await p.text('#swapNote'));
  const other = await p.text('#swapList .song b'), was = await p.run(J(() => window.__jam.S.room.media.id));
  await p.tap('#swapList .song:first-child .hit');
  await p.until([id => window.__jam.S.room.media.id !== id && !window.__jam.audio.paused, was], 'the other song');
  check((await p.text('#nowTitle')) === other && await p.run(J(() => !document.querySelector('#swapDialog').open && window.__jam.S.room.queue.length === 2)), 'one tap, and the right one plays in its place, for everybody', `${other} instead`);
  await p.run(J(() => window.__jam.go('library'))); if ((await p.text('#libTitle')) === 'Library') await open();
  await p.until([t => [...document.querySelectorAll('#libBody .song')][0].querySelector('.why')?.textContent.includes(t), other], 'the list knowing');
  check(true, 'and the list plays that one from now on, under the name it always had', (await row('Night Bus Home')).line);
  // One that still waits is swapped where it waits.
  await p.run(J(() => window.__jam.go('room'))); await p.tab('queue');
  await p.run(J(() => [...document.querySelectorAll('#queueList li')].find(x => x.textContent.includes('Paper Kites')).querySelector('.word').setAttribute('data-wanted', '')));
  await p.tap('#queueList [data-wanted]');
  await p.until(J(() => document.querySelector('#swapDialog').open && document.querySelectorAll('#swapList .song .hit').length > 0), 'the candidates for the one that waits');
  const next = await p.text('#swapList .song b');
  await p.tap('#swapList .song:first-child .hit');
  await p.until([t => window.__jam.S.room.queue[1]?.title === t && !document.querySelector('#swapDialog').open, next], 'the other one in the line');
  check(await p.run(J(() => window.__jam.S.room.queue.length === 2 && window.__jam.S.room.queue[0].title === 'Marigold' && !window.__jam.audio.paused)), 'a song that still waits is swapped in its place, and the music goes on', await p.text('#toast'));
  await sheetDown(p);
  await p.run(J(() => window.__jam.go('library'))); if ((await p.text('#libTitle')) === 'Library') await open();
  // In the list itself: a song nobody has a match for.
  const press = (name, sel) => p.run(J((n, s) => [...document.querySelectorAll('#libBody .song')].find(x => x.querySelector('b').textContent === n).querySelector(s).click()), name, sel);
  await press('Pasoori', '.hit');
  await p.until(J(() => document.querySelector('#swapDialog').open && !document.querySelector('#swapList .skeleton')), 'the choice');
  check((await p.text('#swapTitle')) === 'Choose a song for “Pasoori”', 'a tap on a song without a match asks what it should be, and plays nothing else meanwhile');
  await p.run(J(() => [...document.querySelectorAll('#swapElse button')].find(b => b.textContent === 'Look on YouTube').click()));
  await p.until(J(() => document.querySelector('#swapTube .song .hit')), 'YouTube’s answers');
  check(await p.run(J(() => [...document.querySelectorAll('#swapTube .song')].every(s => s.querySelector('.tag.needs-screen')?.textContent === 'Screen on'))), 'YouTube is one tap further, and every video there says “Screen on”');
  await p.run(J(() => [...document.querySelectorAll('#swapTube .song')].find(s => s.textContent.includes('Pasoori')).querySelector('.hit').setAttribute('data-wanted', '')));
  await p.tap('#swapTube [data-wanted]');
  await p.until(J(() => window.__jam.S.room.media?.type === 'youtube' && window.__jam.S.room.media.title.includes('Pasoori')), 'the video');
  check(true, 'the one they chose plays in the room, because somebody asked for it');
  await p.run(J(() => window.__jam.go('library')));
  await press('Marigold', '.word-key');
  await p.until(J(() => document.querySelector('#swapDialog').open && !document.querySelector('#swapList .skeleton')), 'the candidates again');
  await p.run(J(() => [...document.querySelectorAll('#swapElse button')].find(b => b.textContent === 'None of these').click()));
  await p.until(J(() => [...document.querySelectorAll('#libBody .song')].find(x => x.querySelector('b').textContent === 'Marigold').querySelector('.tag.none')), 'no match');
  check((await p.text('#toast')).startsWith('“Marigold” has no match now, so it’s left out'), '“None of these” leaves it out', await p.text('#toast'));
  await p.tap('#toast button');
  await p.until(J(() => [...document.querySelectorAll('#libBody .song')].find(x => x.querySelector('b').textContent === 'Marigold').querySelector('.tag.lock')), 'the song back');
  check(true, 'and that can be taken back');
  await add(p, song(4), 'now'); await playing(p);
  await press('Paper Kites', 'a.word-key');
  await p.until(J(() => window.opened.length === 1), 'Spotify');
  const there = await p.run(J(() => ({ url: window.opened[0], paused: window.__jam.audio.paused, room: window.__jam.S.room.playing })));
  check(there.url === 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT' && there.paused && there.room, '“Open in Spotify” opens Spotify for them alone: the room pauses just for me, so two songs never mix', there.url);
  await p.until(J(() => { const l = JSON.parse(localStorage.getItem('jam:library')).playlists.find(x => x.name.startsWith('Road')); return l.items.length === 5 && l.items[0].src === 'audius' && Array.isArray(l.items[1]) && l.items[2].src === 'youtube' && l.items[0].was && l.items[0].sp; }), 'the found songs in the playlist');
  check(true, 'and the playlist remembers what was found and what was chosen');
  await p.open(`${BASE}/jam`); await p.run(J(() => window.__jam.go('library'))); await open();
  await p.until(J(() => document.querySelectorAll('#libBody .song').length === 5), 'the list, another day');
  check((await names()) === 'Night Bus Home|A Song Nobody Has|Pasoori|Marigold|Paper Kites' && (await row('Night Bus Home')).line.includes(other) && (await row('A Song Nobody Has')).tag === 'No match' && await p.run(J(() => [...document.querySelectorAll('#libBody .song')][2].querySelector('.tag.needs-screen'))) !== null, 'also after closing OneMeet: same names, same order, same choices');
  await p.run(J(() => { const dt = new DataTransfer(); dt.setData('text/uri-list', 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'); for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })); }));
  await p.until(J(() => document.querySelector('#bringDialog').open && document.querySelector('#bringHow').open), 'the explanation');
  check((await p.text('#bringNote')).includes('doesn’t let other apps'), 'a playlist’s link explains itself, and shows the way that works');
});

await section('A pasted link', async () => {
  const p = await join('Asha', { phone: true });
  const paste = url => p.run(J(u => { const i = document.querySelector('#searchInput'); window.__jam.go('search'); i.value = u; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new ClipboardEvent('paste', { bubbles: true })); }), url);
  await paste('https://www.youtube.com/watch?v=FAKEVIDEO04');
  await p.until(J(() => document.querySelector('.linkcard')), 'the card');
  await wait(600);
  check(await p.run(J(() => document.querySelector('.linkcard b').textContent === 'A YouTube video' && document.querySelector('.linkcard .tag.needs-screen').textContent === 'Screen on' && document.querySelector('.linkcard').textContent.includes('It stops when a phone is locked.') && !window.__jam.S.roomCode)), 'a pasted YouTube link says “Screen on” before anything plays', await p.text('.linkcard'));
  await p.tap('.linkcard .btn.primary');
  await p.until(J(() => window.__jam.S.room?.media?.type === 'youtube'), 'the video');
  check(true, 'and one tap starts a room with it');
  await paste('https://vimeo.com/76979871');
  await p.until(J(() => document.querySelector('dialog.confirm')?.textContent.includes('Share my screen')), 'the way for other pages');
  check(await p.run(J(() => window.__jam.S.room.media.type === 'youtube')), 'a page that plays only itself: the way is sharing the screen, and what plays goes on');
});

await section('When things fail', async () => {
  // Trending doesn't come. No error box: radio stands there.
  const p = await join('Asha', { phone: true, before: `(() => { const real = window.fetch; window.fetch = (u, o) => (String(u).includes('shelf=trending') ? Promise.reject(new Error('down')) : real(u, o)); })()` });
  await p.run(J(() => window.__jam.go('search')));
  await p.until(J(() => document.querySelector('#searchStart .shelf h2')?.textContent === 'Live on the radio' && document.querySelectorAll('#searchStart .shelf')[0].querySelectorAll('.card .hit').length > 2), 'radio instead');
  check(!(await p.run(J(() => /didn’t load|Try again/.test(document.body.innerText)))), 'a shelf that fails shows radio instead of an error');
  await p.run(J(() => localStorage.setItem('jam:shelves', JSON.stringify({ trending: [{ src: 'audius', ref: 'fake1', type: 'audio', title: 'From last time', author: 'Somebody', url: '' }] }))));
  await p.open(`${BASE}/jam`);
  await p.run(J(() => window.__jam.go('search')));
  await p.until(J(() => document.querySelector('#searchStart .shelf .card b')?.textContent === 'From last time'), 'last time’s');
  check(true, 'or what stood there last time');
  // The app's own code doesn't arrive.
  const seen = J(() => { const s = document.querySelector('#stuck'); return s ? getComputedStyle(s).visibility : 'gone'; });
  check((await p.run(seen)) === 'gone', 'a page that works says nothing of trouble');
  await p.send('Network.enable'); await p.send('Network.setBypassServiceWorker', { bypass: true }); await p.send('Network.setBlockedURLs', { urls: ['*/assets/app.*.js'] });
  await p.open(`${BASE}/jam`);
  check((await p.run(seen)) === 'hidden', 'a slow one says nothing yet');
  await p.until(J(() => getComputedStyle(document.querySelector('#stuck')).visibility === 'visible'), 'the words', 16000);
  check(true, 'a page that can’t start says so, with a way to try again');
});

if (!accounts) await section('A name that stays, and everything that’s saved', async () => {
  const p = await join('', { phone: true });
  check(await p.run(J(() => !document.querySelector('.f-room .f-you').classList.contains('on') && document.querySelector('#startBtn').disabled)), 'somebody new: the one in the middle is an outline, and Start waits');
  await p.type('#nameInput', 'Sumit');
  await p.until(J(() => document.querySelector('.f-room .f-you').classList.contains('on') && !document.querySelector('#startBtn').disabled), 'their light');
  await p.run(J(() => document.querySelector('#nameInput').blur()));
  await p.open(`${BASE}/jam`);
  await wait(500);
  check(await p.run(J(() => document.querySelector('#nameInput').value === 'Sumit' && !document.querySelector('#startBtn').disabled && document.querySelector('.f-room .f-you').classList.contains('on'))), 'next time it stands there already, also when they only typed it: one tap, and they’re in');
  // An invite: the name is known there, too.
  const host = await join('Asha', { phone: true });
  await host.tap('#startBtn');
  await host.until(J(() => !!window.__jam.S.roomCode), 'the room');
  await p.open(`${BASE}/?room=${await code(host)}`);
  await p.until(J(() => document.querySelector('#joinDialog')?.open), 'the invite');
  check(await p.run(J(() => document.querySelector('#joinNameInput').value === 'Sumit' && !document.querySelector('#joinGo').disabled)), 'an invite knows it too: one tap on Join is enough');
  await p.type('#joinNameInput', 'Sumit S');
  await p.tap('#joinGo');
  await host.until(J(() => window.__jam.S.room.users.some(u => u.name === 'Sumit S')), 'the other name');
  check(true, 'and whoever wants another name there just types it');
  await p.run(J(() => window.__jam.socket.emitWithAck('chat:send', { text: 'words of mine' })));
  // Everything that's saved. Also something nobody wrote a description for.
  await p.run(J(() => { localStorage.setItem('jam:brandnew', 'xyz'); window.__jam.go('home'); }));
  await p.tap('#frontMe'); await p.tap('#youMe');
  await p.type('#meName', 'Sumit Kumar');
  await p.tap('#meSave');
  await host.until(J(() => window.__jam.S.room.users.some(u => u.name === 'Sumit Kumar')), 'the third name');
  check((await p.run(J(() => localStorage.getItem('jam:name')))) === 'Sumit Kumar', 'the name can be changed in the profile, also in the middle of a room');
  await p.tap('#frontMe');
  await p.run(J(() => [...document.querySelectorAll('#youRows button')].find(b => b.textContent.startsWith('What’s saved about you')).click()));
  await p.until(J(() => [...document.querySelectorAll('.data-row')].some(d => d.textContent.includes('words of mine'))), 'what the live server knows');
  const seen = await p.run(J(async () => {
    const { length } = document.querySelectorAll('#dataList section:not(:nth-last-child(-n+4)) .data-row'), all = document.querySelector('#dataList').textContent;
    return { length, stored: localStorage.length + sessionStorage.length, unknown: all.includes('jam:brandnew') && all.includes('xyz'), name: all.includes('Sumit Kumar'), key: all.includes(localStorage.getItem('jam:cid')) };
  }));
  check(seen.length === seen.stored && seen.unknown && seen.name, 'every single thing in the browser has a line, even one without a description', `${seen.length} lines for ${seen.stored} things`);
  check(!seen.key, 'the number that works like a key stays covered until somebody asks for it');
  await p.run(J(() => { const d = [...document.querySelectorAll('.data-row')].find(x => x.textContent.includes('jam:brandnew')); d.open = true; [...d.querySelectorAll('button')].find(b => b.textContent === 'Delete this').click(); }));
  await p.until(J(() => localStorage.getItem('jam:brandnew') === null), 'the one thing gone');
  check((await p.run(J(() => localStorage.getItem('jam:name')))) === 'Sumit Kumar', 'one thing can be deleted, the others stay');
  await p.tap('#dataWipe');
  await p.run(J(() => [...document.querySelectorAll('dialog.confirm button')].find(b => b.textContent === 'Delete everything').click()));
  await host.until(J(() => ![...document.querySelectorAll('.msg')].some(m => m.textContent.includes('words of mine'))), 'the words gone for the host');
  await p.until(J(() => document.readyState === 'complete' && document.querySelector('.f-pill [data-is=name]')?.value === '' && !localStorage.getItem('jam:name')), 'a fresh start');
  check(true, '“Delete everything” clears this device and what the live server had, also in rooms of others');
});

await section('A planned party', async () => {
  const host = await join('Asha', { face: '💗' });
  await host.start('Plan a party');
  await host.type('#partyName', 'Diwali night');
  check(await host.run(J(() => document.querySelectorAll('#partyChips button').length >= 2 && !!document.querySelector('#partyAt').value)), 'likely times are one tap away, and one is already picked');
  await host.tap('#partyChips button');
  await host.tap('#partyGo');
  await host.until(J(() => document.querySelector('#inviteDialog').open), 'the invite');
  const link = await host.run(J(() => `/r/${window.__jam.S.roomCode}?${window.__jam.S.room.plan.link}`));
  check((await host.text('#inviteNote')).includes('Send the link'), 'planning ends with an invite to send', await host.text('#inviteNote'));
  await host.tap('#inviteDialog [data-close]');
  const counts = J(() => { const t = ['#clockBig', '#clockSmall', '#clockRest'].map(s => document.querySelector(s).getBoundingClientRect()).filter(r => r.height), c = { left: Math.min(...t.map(r => r.left)), right: Math.max(...t.map(r => r.right)), top: Math.min(...t.map(r => r.top)), bottom: Math.max(...t.map(r => r.bottom)) }; return { title: document.querySelector('#nowTitle').textContent, shown: c.right - c.left > 100 && c.left >= 0 && c.right <= innerWidth, under: [...document.querySelectorAll('#row .tube')].filter(t => { const r = t.getBoundingClientRect(); return r.width && r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top; }).length, keys: ['#playBtn', '#nextBtn'].filter(k => document.querySelector(k).offsetParent).length }; });
  const big = await host.run(counts);
  check(big.title === 'Diwali night' && big.shown && !big.under && !big.keys, 'until then the room is a countdown, and nobody’s light stands in front of it', `${await host.text('#partyClock')}, ${JSON.stringify(big)}`);

  // A friend opens the link on a phone: says yes first, then goes in.
  const phone = await join(accounts ? 'Priya' : '', { phone: true, url: BASE + link });
  await phone.until(J(() => document.querySelector('#joinGo').textContent === 'I’m coming' && !document.querySelector('#joinDate').hidden), 'the party invite');
  check((await phone.text('#joinHost')) === 'Asha invited you to' && (await phone.text('#joinName')) === 'Diwali night', 'the invite says who, what and when', await phone.text('#joinLine'));
  if (process.env.SHOTS) await phone.shot(`${process.env.SHOTS}/party-invite.png`);
  if (!accounts) await phone.type('#joinNameInput', 'Priya');
  await phone.tap('#joinGo');
  await host.until(J(() => document.querySelector('#partyComing').textContent.includes('Priya')), 'Priya on the list');
  check(await phone.run(J(() => !document.querySelector('#joinYes').hidden && document.querySelector('#joinForm').hidden)), '“I’m coming” puts them on the list without going in', await host.text('#partyComing'));
  const seen = J(() => ({ words: ['joinDate', 'joinHost', 'joinName', 'joinLine', 'joinGo', 'joinIn'].map(id => document.getElementById(id).innerText.replace(/\s+/g, ' ')), at: ['joinDate', 'joinName', 'joinGo', 'joinIn'].map(id => document.getElementById(id).getBoundingClientRect().top) }));
  const dev = await slowly('Dev', BASE + link), first = await dev.run(seen);
  await dev.go();
  await dev.until(J(() => document.querySelector('#joinComing').textContent.includes('coming')), 'who’s coming');
  const then = await dev.run(seen), moved = Math.max(...first.at.map((y, i) => Math.abs(y - then.at[i])));
  check(first.words[1] === 'Asha invited you to' && first.words[2] === 'Diwali night' && first.words.join() === then.words.join() && moved < 1, 'the party’s day, hour and buttons are there in the first picture, and stay where they are', first.words.join(' | '));
  const esha = await slowly('Esha', BASE + link);
  await esha.tap('#joinGo'); await esha.go();
  await host.until(J(() => window.__jam.S.room.plan.coming.some(p => p.name === 'Esha')), 'Esha on the list');
  check(!await code(esha), '“I’m coming”, pressed before the program is there, counts as well');
  await phone.tap('#joinCal');
  check((await phone.run(J(() => [...document.querySelectorAll('.menu button')].map(b => b.textContent)))).length === 2, 'and offers their own calendar');
  await phone.run(J(() => document.querySelector('.menu button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))));
  await phone.tap('#joinDialog [data-close]');
  await you(phone);
  await phone.until(J(() => !document.querySelector('#partyShelf').hidden), 'the party in the list');
  check((await phone.text('#partyCards')).includes('Diwali night'), 'the party waits behind “You”', (await phone.text('#partyCards')).replace(/\s+/g, ' '));
  if (process.env.SHOTS) await phone.shot(`${process.env.SHOTS}/party-home.png`);
  await phone.tap('#partyCards .hit');
  await phone.tap('#joinWait');
  await phone.until(J(() => window.__jam.S.roomCode && !document.querySelector('#party').hidden), 'the waiting room');
  await wait(600);
  const small = await phone.run(counts);
  check(small.shown && !small.under && !small.keys, 'on a phone too', JSON.stringify(small));
  await add(phone, [song(4)]);
  await add(host, [song(9)], 'now');
  await host.until(J(() => window.__jam.S.room.queue.length === 2 && !window.__jam.S.room.media), 'two songs waiting');
  if (process.env.SHOTS) { await host.shot(`${process.env.SHOTS}/party-laptop.png`); await phone.shot(`${process.env.SHOTS}/party-phone.png`); }
  // Bring the time closer, then watch it start by itself.
  const at = await host.run(J(async () => { const now = await window.__jam.socket.emitWithAck('time:ping'), t = now + 9000; await window.__jam.socket.emitWithAck('room:plan', { at: t, tz: 'Asia/Kolkata' }); return t; }));
  await phone.until(J(() => document.querySelector('#partyClock').classList.contains('last')), 'the last ten seconds');
  await phone.run(J(() => { const box = document.querySelector('#partyClock'), seen = window.__counted = []; new MutationObserver(() => { const n = box.hidden ? 'gone' : document.querySelector('#clockBig').textContent; if (seen.at(-1)?.[0] !== n) seen.push([n, Date.now(), document.querySelector('#nowTitle').textContent]); }).observe(box, { attributes: true, childList: true, characterData: true, subtree: true }); }));
  if (process.env.SHOTS) { await wait(3000); await phone.shot(`${process.env.SHOTS}/party-last.png`); }
  await Promise.all([playing(host), playing(phone)]);
  await wait(2500);
  const [a, b] = await Promise.all([host, phone].map(startedAt)), late = Math.round((a + b) / 2 - at);
  check(Math.abs(late) < 60 && Math.abs(a - b) < 60, 'at that second the music starts on both, by itself', `${late} ms from the time, ${Math.round(Math.abs(a - b))} ms apart`);
  const counted = await phone.run(J(() => window.__counted)), gone = counted.find(c => c[0] === 'gone');
  check(counted.map(c => c[0]).join(' ').endsWith('3 2 1 gone') && Math.abs(gone[1] - at) < 250 && counted.at(-2)[2] === 'Diwali night', 'the countdown goes all the way to 1, and the room opens with the first beat', `${counted.map(c => c[0]).join(' ')}, ${gone ? gone[1] - at : '?'} ms from the time`);
  check(await phone.run(J(() => document.querySelector('#party').hidden && document.querySelector('#partyClock').hidden && document.querySelector('#nowTitle').textContent === 'Neon Autorickshaw' && !!document.querySelector('#playBtn').offsetParent)), 'and the clock makes way for the song');
});

await section('Loud mode', async () => {
  const { host, friends: [phone], code: c } = await room(['Priya'], { songs: [song(4), song(9), song(2)] });
  await host.run(J(() => window.__jam.socket.emitWithAck('room:settings', { repeat: 'one' })));
  const loud = p => p.until(J(() => window.__jam.deck() === 'loud' && window.__jam.loudTime() > 0.3), `${p.name}: the loud player`, 15000);
  await menu(host, 'Loud mode');
  await host.until(J(() => !document.querySelector('#loudView').hidden && document.querySelector('#loudCount').textContent === 'of 1'), 'loud mode');
  await phone.until(J(() => document.querySelector('#toast').textContent.includes('one big speaker')), 'the news');
  await phone.tap('#toast button');
  await phone.until(J(() => document.querySelector('#loudNumber').textContent === '2'), 'its number');
  check(true, 'the host starts it, a friend adds their phone with one tap, and each phone shows its number');
  const third = await join('Meera', { phone: true, url: `${BASE}/r/${c}?loud=1` });
  await third.tap('#joinGo');
  await third.until(J(() => document.querySelector('#loudNumber').textContent === '3' && document.querySelector('#loudCount').textContent === 'of 3'), 'the third phone', 15000);
  check(true, 'scanning “Add a phone” joins the room and the speaker in one go');
  const all = [host, phone, third];
  await Promise.all(all.map(loud));
  await wait(4000);
  // On a busy computer the sound itself stumbles now and then, by 10 or 20 ms. A phone notices that after some 4 seconds, and catches up
  // by 4 ms a second, so that nobody hears it.
  const patient = { good: 5, most: 5, tries: 24 }, apart = await settle(all, patient);
  check(apart.ok, 'three devices play the same moment, by their sound cards’ own clocks', apart.note);
  // A cable, a Bluetooth speaker: the sound of one device moves somewhere else.
  await third.run(J(() => { window.__made = 0; const Real = window.AudioContext; window.AudioContext = class extends Real { constructor(...a) { super(...a); window.__made++; } }; navigator.mediaDevices.dispatchEvent(new Event('devicechange')); }));
  await third.until(J(() => window.__made === 1 && window.__jam.deck() === 'loud' && document.querySelector('#toast').textContent.includes('moved to another')), 'a new way out');
  await wait(2500);
  const moved = await settle(all, patient);
  check(moved.ok, 'when its sound moves to another speaker, a phone starts again there, in step', moved.note);
  // Lining up by ear, with a pretend room: phone 2 is heard 60 ms late, phone 3 is 25 ms early.
  await phone.run(J(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext(), out = ctx.createMediaStreamDestination(), chirp = await ctx.decodeAudioData(await (await fetch('/chirp.mp3')).arrayBuffer());
      const hiss = ctx.createBufferSource(), noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      noise.getChannelData(0).forEach((_, i, a) => { a[i] = (Math.random() - 0.5) * 0.03; });
      hiss.buffer = noise; hiss.loop = true; hiss.connect(out); hiss.start();
      while (!ctx.currentTime) await new Promise(r => setTimeout(r, 10)); // on a busy computer it takes a moment until its clock runs
      window.__jam.socket.once('loud:tune', t => {
        const zero = ctx.currentTime - Date.now() / 1000, late = [0, 0.06, -0.025]; // the server runs on this computer, so its clock is this one
        for (let i = 0; i < t.passes * t.order.length; i++) for (const [echo, g] of [[0, 0.3], [0.006, 0.35]]) {
          const s = ctx.createBufferSource(), vol = ctx.createGain(); s.buffer = chirp; vol.gain.value = g; s.connect(vol).connect(out); s.start(zero + (t.at + i * t.slot) / 1000 + late[i % 3] + echo - 0.05);
        }
      });
      return out.stream;
    };
  }));
  // Chrome drops 10 ms of a recording now and then. Lining up sees through that, unless it's in the first or the last turn. Then it says so, and people try again.
  let said = '', tries = 0;
  while (!said.startsWith('3 phones') && tries < 3) {
    if (tries++) for (const p of all) await p.run(J(() => { window.__jam.loud.trim = 0; })); // (what the pretend microphone hears doesn't move along)
    await phone.tap('#loudTune');
    await host.until(J(() => document.querySelector('#loudNote').textContent.includes('Lining up')), 'the quiet');
    if (process.env.SHOTS) { await wait(2700); await phone.shot(`${process.env.SHOTS}/loud-tune.png`); }
    await host.until(J(() => !document.querySelector('#loudNote').textContent.includes('Lining up')), 'the result', 15000);
    said = await host.text('#loudNote');
  }
  const trims = await Promise.all(all.map(p => p.run(J(() => window.__jam.loud.trim)))), heard = await phone.run(J(() => window.__jam.loud.heard?.map(h => Math.round(h.off)).join(' ')));
  check(Math.abs(trims[0]) < 1.5 && Math.abs(trims[1] - 60) < 1.5 && Math.abs(trims[2] + 25) < 1.5, 'one phone listens, hears who’s late, and everyone shifts by the right amount', `${trims.map(t => `${t.toFixed(1)} ms`).join(', ')}; heard ${heard}${tries > 1 ? `, try ${tries}` : ''}`);
  check(said.startsWith('3 phones lined up. They were 85 ms apart'), 'and says what it found', said);
  await host.run(J(() => window.__jam.socket.emitWithAck('player:seek', { position: 1 }))); // plenty of song left for what follows
  await wait(3500);
  let a, b, d;
  const lined = async () => { [a, b, d] = await Promise.all(all.map(startedAt)); return Math.abs((a - b) - 60) < 5 && Math.abs((d - a) - 25) < 5; };
  for (let i = 0; i < patient.tries && !await lined(); i++) await wait(500);
  check(await lined(), 'the music has moved with it', `phone 2 plays ${Math.round(a - b)} ms earlier, phone 3 ${Math.round(d - a)} ms later`);
  // The sound walks round the ring.
  await host.tap('#loudEffect [data-v="circle"]');
  await phone.until(J(() => window.__jam.loud.effect === 'circle'), 'the circle');
  const walk = [];
  for (let i = 0; i < 12; i++) { walk.push(await host.run(J(() => [...document.querySelectorAll('#loudRing li')].map(li => Number(li.style.getPropertyValue('--level'))).reduce((m, v, k, l) => (v > l[m] ? k : m), 0)))); await wait(400); }
  check(new Set(walk).size === 3, 'in a circle, the sound goes from phone to phone', walk.map(x => x + 1).join(' '));
  if (process.env.SHOTS) { await host.shot(`${process.env.SHOTS}/loud-laptop.png`); await phone.shot(`${process.env.SHOTS}/loud-phone.png`); }
  // The next song, and leaving.
  await host.run(J(() => window.__jam.socket.emitWithAck('media:next')));
  await host.until(J(() => window.__jam.plan().item.title === 'Copper Wire' && window.__jam.deck() === 'loud' && window.__jam.loudTime() > 1), 'the next song', 15000);
  await phone.tap('#loudClose');
  await playing(phone);
  await host.until(J(() => document.querySelector('#loudCount').textContent === 'of 2'), 'one phone less');
  check(await phone.run(J(() => window.__jam.deck() === 'audio' && document.querySelector('#loudView').hidden)), 'a phone that leaves goes on playing the ordinary way');
});

await section('Friends', async () => {
  const { host, friends: [phone, stranger], code: c } = await room(['Priya', 'Kabir']);
  const pick = (p, name, label) => p.run(J((n, l) => { const li = [...document.querySelectorAll('#peopleList li')].find(x => x.querySelector('b').firstChild.textContent === n); li.querySelector('.icon').click(); [...document.querySelectorAll('.menu button')].find(b => b.textContent === l).click(); }), name, label);
  await host.tab('people');
  await pick(host, 'Priya', 'Add as a friend');
  await phone.until(J(() => document.querySelector('.knock')?.textContent.includes('Asha wants to be friends')), 'the question');
  if (process.env.SHOTS) await phone.shot(`${process.env.SHOTS}/friends-knock.png`);
  check(await phone.run(J(() => document.body.dataset.view === 'room' && ['#playBtn', '#meBtn', '#nextBtn', '#chatBtn', '#addBtn', '#inviteBtn', '#roomDown'].every(k => { const r = document.querySelector(k).getBoundingClientRect(); return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(k); }))), 'the question leaves the room’s keys free');
  await wait(500); // (a question that has just come up doesn't take a tap that was meant for something else)
  await phone.tap('.knock .primary');
  await host.until(J(() => document.querySelector('#toast').textContent === 'You and Priya are friends now'), 'the yes');
  check(await stranger.run(J(() => !JSON.parse(localStorage.getItem('jam:friends') || '[]').length)), 'two people become friends when both say yes; nobody else is involved');
  // Priya leaves the room, and sees what Asha is playing.
  await phone.more('Leave room');
  await phone.until(J(() => !window.__jam.S.roomCode), 'having left'); await wait(500);
  if (await phone.run(J(() => document.querySelector('#recapDialog').open))) await phone.tap('#recapDialog [data-close]');
  await phone.until(J(() => document.querySelector('#frontMe .f-news') && document.querySelector('#frontMe').title === '1 friend is listening'), 'the mark on “You”', 12000);
  check(true, 'a small mark on “You” says that a friend is listening');
  await you(phone);
  await phone.until(J(() => /by (Delhi Static|Mira)|Copper Wire|Neon/.test(document.querySelector('#friendCards')?.textContent || '')), 'Asha in the list', 12000);
  check((await phone.text('#friendCards .friend .grow')).includes('Asha'), 'and behind it stands what she’s listening to right now', (await phone.text('#friendCards')).replace(/\s+/g, ' '));
  if (process.env.SHOTS) await phone.shot(`${process.env.SHOTS}/friends-home.png`);
  check(!(await phone.run(J(x => JSON.stringify(document.querySelector('#friendCards').innerHTML).includes(x)), c)), 'without giving away the room');
  await phone.tap('#friendCards .btn');
  await host.until(J(() => document.querySelector('.knock')?.textContent.includes('wants to join you')), 'the knock');
  check((await phone.text('#friendCards .btn')) === 'Asked', 'joining takes a yes');
  await wait(500);
  await host.tap('.knock .primary');
  await playing(phone);
  check((await code(phone)) === c && await phone.run(J(() => !document.querySelector('#youDialog').open && document.body.dataset.view === 'room')), 'and then they’re in, with music');
  // Together in a room: the list says so.
  await wait(1500);
  await phone.run(J(() => window.__jam.go('home'))); await wait(500);
  await you(phone);
  await phone.until(J(() => document.querySelector('#friendCards .grow .line').textContent === 'Here with you'), 'being together');
  await phone.run(J(() => document.querySelector('#youDialog').close()));
  // One switch hides you.
  await menu(host, 'Room settings');
  await host.run(J(() => document.querySelector('#prefShow').click()));
  await host.run(J(() => document.querySelector('#settingsDialog').close()));
  await you(phone);
  await phone.until(J(() => document.querySelector('#friendCards .friend').classList.contains('off')), 'Asha going invisible', 12000).catch(() => {});
  check(await phone.run(J(() => document.querySelector('#friendCards .friend').classList.contains('off'))), 'one switch makes you invisible');
});

await section('Songs from your own phone', async () => {
  const wav = path.join(tmpdir(), 'My Song - Terrace Demo.wav');
  writeFileSync(wav, Buffer.from(await (await fetch(`${music.url}/tone-6.mp3`)).arrayBuffer()));
  const { host, friends: [phone, laptop] } = await room(['Priya', 'Kabir'], { songs: [] });
  await laptop.run(J(() => { window.RTCPeerConnection = undefined; })); // a network where direct connections fail
  const pick = async (p, file) => { await p.send('DOM.enable'); const { root } = await p.send('DOM.getDocument'); const { nodeId } = await p.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#filePicker' }); await p.send('DOM.setFileInputFiles', { nodeId, files: [file] }); };
  const mine = (ms = 15000) => p => p.until(J(() => window.__jam.plan()?.item?.title === 'My Song - Terrace Demo' && !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.3), `${p.name}: the song from Asha’s phone`, ms);
  await pick(host, wav);
  // Friends are listening to something already: a new song waits its turn, and the key says so. One more tap plays it.
  await host.until(J(() => document.querySelector('#toast button')?.textContent === 'Add to the queue'), 'the file being read');
  await host.tap('#toast button');
  await host.until(J(() => /^Added “My Song - Terrace Demo” to the queue/.test(document.querySelector('#toast').textContent) && document.querySelector('#toast button')?.textContent === 'Play now'), 'the song in the line');
  check(await phone.run(J(() => window.__jam.S.room.media.src !== 'file' && window.__jam.S.room.queue[0]?.src === 'file')), 'while friends listen, a song from your phone waits its turn');
  await host.tap('#toast button');
  await mine()(host);
  check((await host.text('#nowTitle')) === 'My Song - Terrace Demo', 'and with one more tap it plays in the room');
  await mine()(phone);
  check(true, 'a friend’s phone gets it straight from yours');
  await mine(20000)(laptop);
  check(true, 'and through the server’s backup route when phones can’t connect directly');
  await wait(1800);
  check((await spread([host, phone, laptop])) < 80, 'all in step', `${await spread([host, phone, laptop])} ms apart`);
  check(await phone.run(J(() => window.__jam.audio.src.startsWith('blob:'))), 'nothing was uploaded: friends play their own copy in memory');
  await host.open(`${BASE}/jam`);
  await host.run(J(() => window.__jam.go('library')));
  await wait(1600);
  check((await host.text('#libBody')).includes('1 song'), 'the song is still in “From this device” after a refresh');
});

await section('A phone full of songs, covers and all', async () => {
  const files = ownSongs(60);
  const { host, friends: [phone] } = await room(['Priya'], { songs: [] });
  await playing(host); await host.tap('#playBtn'); // nobody hears anything now, so her songs may start at once
  await phone.until(J(() => !window.__jam.S.room.playing), 'the silence');
  for (const [from, key] of [[0, 'Play in the room'], [30, 'Add to the queue']]) {
    await pickFiles(host, files.slice(from, from + 30));
    await host.until([k => document.querySelector('#toast button')?.textContent === k, key], `the songs being read, and “${key}”`, 40000);
    await host.tap('#toast button');
    await phone.until([n => window.__jam.S.room.queue.length === n && window.__jam.S.room.media.src === 'file', from + 29], `song ${from + 30} reaching a friend`, 20000);
  }
  check(true, 'sixty songs in two goes: a friend sees them all. In a silent room the first one plays at once, and with music on they wait their turn');
  const covers = J(s => { const all = [...document.querySelectorAll(`${s} .cover img`)], near = all.filter(i => i.getBoundingClientRect().top < innerHeight); return { near: near.length, there: near.filter(i => i.naturalWidth > 0).length, all: all.filter(i => i.src).length }; });
  await phone.tab('queue');
  await phone.until(J(() => { const near = [...document.querySelectorAll('#queueList .cover img')].filter(i => i.getBoundingClientRect().top < innerHeight); return near.length > 3 && near.every(i => i.naturalWidth > 0); }), 'the covers', 15000);
  await wait(500); // (the sheet has come to rest: until then, more rows come into sight)
  await phone.until(J(() => [...document.querySelectorAll('#queueList .cover img')].filter(i => i.getBoundingClientRect().top < innerHeight).every(i => i.naturalWidth > 0)), 'the covers of the rows that came into sight', 15000);
  const seen = await phone.run(covers, '#queueList');
  check(seen.there === seen.near && seen.all < 40, 'covers come from her phone, only the ones he’s about to see', `${seen.all} of 59 fetched`);
  if (process.env.SHOTS) await phone.shot(`${process.env.SHOTS}/own-songs.png`);
  const before = await host.run(J(() => { const { S, socket } = window.__jam, id = S.myId; socket.io.engine.close(); return { id, queue: S.room.queue.map(q => q.id).join() }; }));
  await host.until(`() => { const { S, socket } = window.__jam; return socket.connected && S.myId === socket.id && S.myId !== '${before.id}'; }`, 'coming back with sixty songs', 15000);
  check((await host.run(J(() => window.__jam.S.room.queue.map(q => q.id).join()))) === before.queue, 'a lost signal: she’s back in the room, with every song');
  await phone.run(J(() => document.querySelector('#queueList .song:last-child').scrollIntoView()));
  await phone.until(J(() => document.querySelector('#queueList .song:last-child .cover img')?.naturalWidth > 0), 'the last cover', 15000);
  check(true, 'further down the list, the covers there come too');
});

await section('A song that isn’t on every phone', async () => {
  const { host, code: c } = await room([], { songs: [], hostPhone: true }), priya = await voiceOnly('Priya'), ravi = await voiceOnly('Ravi');
  await priya.join(c); await ravi.join(c);
  await host.run(J(() => window.__jam.socket.emitWithAck('room:settings', { autoplay: false })));
  await pickFiles(host, ownSongs(2, 'Terrace'));
  await host.until(J(() => document.querySelector('#toast button')?.textContent === 'Add to the queue'), 'the songs being read', 20000); await host.tap('#toast button');
  await host.until(J(() => window.__jam.S.room.queue.length === 2), 'two songs in the line');
  await host.run(J(() => window.__jam.socket.emitWithAck('queue:play', { id: window.__jam.S.room.queue[0].id })));
  await host.until(J(() => window.__jam.S.room.media.src === 'file' && !window.__jam.audio.paused), 'her own song');
  const says = J(() => ({ text: document.querySelector('#notice').hidden ? '' : document.querySelector('#noticeText').textContent, keys: [...document.querySelectorAll('#noticeActions button')].filter(b => b.offsetParent).map(b => b.textContent || b.getAttribute('aria-label')) }));
  priya.socket.emit('presence:status', { status: 'missing' });
  await host.until(J(() => /Priya/.test(document.querySelector('#noticeText').textContent)), 'the line about Priya’s phone');
  check((await host.run(says)).text === 'Priya’s phone doesn’t have this song.', 'a phone without the song is named on the others', JSON.stringify(await host.run(says)));
  await host.tab('people');
  check(await host.run(J(() => [...document.querySelectorAll('#peopleList li')].find(l => l.textContent.includes('Priya')).textContent.includes('Doesn’t have this song'))), 'and in the list of people');
  await sheetDown(host);
  // Ravi's songs are only on Ravi's phone, and Ravi goes.
  const hers = i => ({ src: 'file', ref: i.toString(16).padStart(32, '0'), title: `Hostel nights ${i}`, duration: 200, size: 5e6, mime: 'audio/mpeg', art: '' });
  await ravi.ask('song:add', { tracks: [hers(1), hers(2)], mode: 'now' }); ravi.close();
  await host.until(J(() => /^This phone doesn’t have the song\. It was on Ravi’s phone/.test(document.querySelector('#noticeText').textContent)), 'the reason on this phone', 20000);
  check((await host.run(says)).keys.join() === 'Next song', 'a phone without the song says so, and whose phone it was on, with one key to go on', JSON.stringify(await host.run(says)));
  await priya.ask('media:failed', { id: priya.room.media.id });
  await host.until(J(() => /skipped/.test(document.querySelector('#toast').textContent)), 'the songs being skipped', 9000);
  const told = await host.text('#toast');
  check(/^“Hostel nights 1” and 1 more song aren’t on any phone here, so they were skipped$/.test(told), 'songs that no phone has are skipped at once, with the reason', told);
  await host.until(J(() => /^Terrace/.test(window.__jam.S.room.media?.title || '') && !window.__jam.audio.paused), 'the next song', 12000);
  check(true, 'and the next one that somebody has plays');
  priya.close();
});

await section('A film everyone has', async () => {
  const mine = path.join(tmpdir(), 'Sholay.1975.1080p.x264.webm'), theirs = path.join(tmpdir(), 'sholay copy.webm'), other = path.join(tmpdir(), 'sholay directors cut.webm');
  for (const [from, to] of [['film', mine], ['film', theirs], ['film-longer', other]]) copyFileSync(new URL(`../fixtures/${from}.webm`, import.meta.url), to);
  const { host, friends: [phone] } = await room(['Priya'], { songs: [] });
  for (const p of [host, phone]) { await p.send('DOM.enable'); await p.send('Page.setInterceptFileChooserDialog', { enabled: true }); }
  const pick = async (p, file) => { const { root } = await p.send('DOM.getDocument'), { nodeId } = await p.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#filmFile' }); await p.send('DOM.setFileInputFiles', { nodeId, files: [file] }); };
  await menu(host, 'Watch a film together');
  await host.tap('#filmStart');
  await pick(host, mine);
  await host.until(J(() => window.__jam.deck() === 'video' && document.querySelector('#fileVideo')?.currentTime > 0.5), 'the film', 15000);
  check((await host.text('#nowTitle')) === 'Sholay (1975)', 'a film from your own device plays, with a tidy name', await host.text('#nowTitle'));
  await phone.until(J(() => !document.querySelector('#filmPick').hidden), 'the question');
  check((await phone.text('#filmPick')).startsWith('Asha is playing “Sholay (1975)”') && await phone.run(J(() => window.__jam.S.room.media.url === '')), 'friends are asked for their own copy; nothing is sent to them');
  if (process.env.SHOTS) await phone.shot(`${process.env.SHOTS}/film-pick.png`);
  await phone.tap('#filmChoose');
  await pick(phone, other);
  await phone.until(J(() => document.querySelector('dialog.confirm')?.textContent.includes('13 s longer')), 'the warning');
  check(true, 'a different cut is noticed by its length');
  await phone.run(J(() => [...document.querySelectorAll('dialog.confirm button')].find(b => b.textContent === 'Cancel').click()));
  await phone.tap('#filmChoose');
  await pick(phone, theirs);
  await phone.until(J(() => window.__jam.deck() === 'video' && document.querySelector('#fileVideo')?.currentTime > 1), 'their copy', 15000);
  await wait(3500);
  const ms = await spread([host, phone]);
  check(ms < 90, 'both watch the same moment', `${ms} ms apart`);
  if (process.env.SHOTS) { await host.shot(`${process.env.SHOTS}/film-laptop.png`); await phone.shot(`${process.env.SHOTS}/film-phone.png`); }
  await host.tap('#playBtn');
  await phone.until(J(() => document.querySelector('#fileVideo').paused), 'the pause');
  check(true, 'the host’s pause stops the film for everyone');
});

await section('Guests at a party', async () => {
  const { host, code: c } = await room([]);
  await host.tap('#inviteBtn');
  await host.tap('#inviteKind [data-v="guest"]');
  check((await host.text('#inviteNote')).includes('their phones stay silent'), 'an invite can be just for adding songs');
  await host.tap('#inviteDialog [data-close]');
  const guest = await join('Zoya', { phone: true, url: `${BASE}/r/${c}?guest=1` });
  await guest.until(J(() => document.querySelector('#joinGo').textContent === 'Add songs'), 'the guest invite');
  await guest.tap('#joinGo');
  await guest.until(J(() => window.__jam.S.roomCode && document.body.dataset.view === 'search'), 'the search page');
  await guest.type('#searchInput', 'mira');
  await guest.tap('#searchResults .song .acts .icon:not([hidden])');
  await host.until(J(() => window.__jam.S.room.queue.some(q => q.by === 'Zoya')), 'the guest’s song');
  check(await guest.run(J(() => window.__jam.audio.paused && window.__jam.local.remote)) && await host.run(J(() => window.__jam.S.room.users.find(u => u.name === 'Zoya').status === 'remote')), 'scan, name, search: songs go in, and the guest’s phone stays silent');
  check(await guest.run(J(() => localStorage.getItem('jam:remote') !== '1')), 'only for this party, not for good');
});

await section('Calling people back', async () => {
  // Chrome's own push service can't be reached here, so this browser gives another address. Everything else is the real thing.
  const before = `{ const pair = crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']).then(k => crypto.subtle.exportKey('raw', k.publicKey)); const b = x => btoa(String.fromCharCode(...new Uint8Array(x))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=/g, '');
    PushManager.prototype.subscribe = async () => ({ endpoint: 'http://localhost:${PORT + 12}/priya', toJSON: () => sub, unsubscribe: async () => true }); let sub; pair.then(k => { sub = { endpoint: 'http://localhost:${PORT + 12}/priya', keys: { p256dh: b(k), auth: b(new Uint8Array(16)) } }; }); PushManager.prototype.getSubscription = async () => null; Notification.requestPermission = async () => 'granted'; }`;
  const { host, code: c } = await room([]);
  const phone = await join('Priya', { phone: true, url: `${BASE}/r/${c}`, before });
  await phone.tap('#joinGo'); await playing(phone);
  await phone.more('Settings');
  await phone.until(J(() => document.querySelector('#settingsDialog').open && !document.querySelector('#callsRow').hidden), 'the switch');
  await phone.run(J(() => document.querySelector('#prefCalls').click()));
  await phone.until(J(() => localStorage.getItem('jam:calls') === '1' && document.querySelector('#prefCalls').checked), 'calls being on');
  check(true, 'one switch, and this phone can be called');
  await phone.quit();
  await host.until(J(() => window.__jam.S.room.users.length === 1), 'Priya having left', 20000);
  await host.tap('#inviteBtn'); await host.tap('#inviteCall');
  await host.until(J(() => document.querySelector('#callList .person')?.textContent.includes('Priya') && !document.querySelector('#callAll').hidden), 'Priya in the list');
  await host.tap('#callAll');
  await until(() => calls.includes('/priya'), { what: 'the call' });
  check(true, 'the host sees who was here before, and one tap calls them');
  // What arrives at a phone: the browser hands it to the part of OneMeet that works in the background.
  const other = await join('Kabir', { phone: true });
  let reg = null; other.on('ServiceWorker.workerRegistrationUpdated', e => { reg = e.registrations.find(r => r.scopeURL.startsWith(BASE))?.registrationId || reg; });
  await other.allow(BASE, 'notifications');
  await other.run(J(() => navigator.serviceWorker.ready.then(() => true)));
  await other.send('ServiceWorker.enable'); await until(() => reg, { what: 'the background part' });
  await other.send('ServiceWorker.deliverPushMessage', { origin: BASE, registrationId: reg, data: JSON.stringify({ title: 'Asha is playing', body: 'Neon Autorickshaw', url: `/?room=${c}`, tag: 'call-1' }) });
  await other.until(J(() => navigator.serviceWorker.ready.then(r => r.getNotifications()).then(l => l[0]?.title === 'Asha is playing' && l[0].body === 'Neon Autorickshaw' && l[0].data.url.startsWith('/?room='))), 'the notification');
  check(true, 'and it shows up as a notification with the song’s name, and leads into the room');
});

await section('Rooms from before', async () => {
  const p = await join('Asha', { phone: true, before: "localStorage.getItem('jam:recent') || localStorage.setItem('jam:recent', JSON.stringify([{ code: 'GHST23', name: 'A room that ended', at: Date.now() - 1e6 }]));" });
  await p.until(J(() => localStorage.getItem('jam:recent') === '[]'), 'the ended room being gone');
  await you(p);
  check(await p.run(J(() => document.querySelector('#roomsShelf').hidden)), 'a room that has ended leaves the list behind “You” by itself');
  await p.tap('#youDialog [data-close]');
  await p.tap('#startBtn'); await p.until(J(() => window.__jam.S.roomCode), 'a room');
  await add(p, song(1), 'now'); const c = await code(p);
  // A friend stays when I go: the first screen leads back in with one tap.
  const friend = await join('Priya', { phone: true, url: `${BASE}/?room=${c}` }); await friend.tap('#joinGo'); await playing(friend);
  await menuLeave(p);
  await p.until(J(() => !document.querySelector('#frontBack').hidden), 'the way back');
  const way = (await p.text('#frontBack')).replace(/\s+/g, ' ');
  check(/1 inside, Night Bus Home/.test(way) && way.endsWith('Join'), 'while a friend is still in there, the first screen says so, with the song', way);
  await p.tap('#frontBack'); await playing(p);
  check((await code(p)) === c, 'and one tap leads back in');
  await menuLeave(p); await friend.run(J(() => window.__jam.socket.emit('room:leave', {})));
  await you(p);
  await p.until(J(() => document.querySelectorAll('#roomCards li').length === 1), 'the room I left');
  await p.tap('#roomCards .icon');
  await p.until(J(() => document.querySelector('#roomsShelf').hidden), 'an empty list');
  check(true, 'and a room can be taken off the list with one tap');
});

await section('Reels together', async () => {
  const { host, friends: [phone, laptop] } = await room(['Priya', 'Kabir']);
  const on = p => p.until(J(() => { const r = window.__jam.reels(); return r && (r.src === 'instagram' || (r.playing && r.at > 0.3)); }), `${p.name}: the reel`, 15000);
  const same = async ps => { const l = await Promise.all(ps.map(p => p.run(J(() => window.__jam.reels()?.ref)))); return l.every(x => x && x === l[0]); };
  await host.more('Reels together');
  for (const p of [host, phone, laptop]) await on(p);
  check(await same([host, phone, laptop]) && await phone.run(J(() => window.__jam.audio.paused)), 'one tap, and everybody sees the same reel, with the music paused');
  await wait(1500);
  const off = await Promise.all([host, phone, laptop].map(p => p.run(J(() => { const r = window.__jam.reels(); return Math.abs(r.at - r.should); }))));
  check(Math.max(...off) < 0.8, 'at the same moment of it', `${off.map(x => x.toFixed(2)).join(', ')} s off`);
  const uncovered = J(() => { const r = document.querySelector('#reelFrame > *').getBoundingClientRect(); return r.width >= 200 && r.height > r.width * 1.5 && [0.03, 0.5, 0.97].every(x => [0.02, 0.5, 0.98].every(y => document.elementFromPoint(r.x + r.width * x, r.y + r.height * y)?.closest('#reelFrame'))); });
  check((await Promise.all([host, phone, laptop].map(p => p.run(uncovered)))).every(Boolean), 'upright, and nothing lies over it');
  const first = await phone.run(J(() => window.__jam.reels().ref));
  const at = await phone.run(J(() => { const r = document.querySelector('.reels-what').getBoundingClientRect(); return { x: r.x + 40, y: r.y + 20 }; }));
  const m = (type, y, buttons) => phone.send('Input.dispatchMouseEvent', { type, x: at.x, y, button: 'left', buttons, clickCount: 1 });
  await m('mousePressed', at.y, 1); for (let i = 1; i <= 6; i++) { await m('mouseMoved', at.y - i * 15, 1); await wait(20); } await m('mouseReleased', at.y - 90, 0);
  await laptop.until(`() => window.__jam.reels()?.ref !== '${first}'`, 'the next reel');
  await wait(300);
  check(await same([host, phone, laptop]), 'a friend swipes, and everybody moves on');
  await phone.type('#reelsText', 'haha this one');
  await phone.run(J(() => document.querySelector('#reelsSay').requestSubmit()));
  await host.until(J(() => document.querySelector('#reelsLine').textContent.includes('haha this one')), 'the words below the reel');
  await phone.type('#reelsText', 'https://www.instagram.com/reel/DAbc_123-x/?igsh=1');
  await phone.run(J(() => document.querySelector('#reelsSay').requestSubmit()));
  await host.until(J(() => document.querySelector('#reelNext').textContent.includes('from Priya')), 'Priya’s reel, next');
  check(true, 'words appear below the reel, and a pasted Instagram link comes next');
  await wait(400); await host.tap('#reelNext');
  await laptop.until(J(() => document.querySelector('#reelFrame .insta')?.src === 'https://www.instagram.com/reel/DAbc_123-x/embed/'), 'Instagram’s frame');
  check(await laptop.run(J(() => document.querySelector('.reel-box').offsetWidth === 0)), 'it stands in Instagram’s own frame');
  await phone.tap('#reelsClose');
  await phone.until(J(() => document.querySelector('#reelsView').hidden && !document.querySelector('#reelsBack').hidden), 'the way back');
  check(await laptop.run(J(() => !document.querySelector('#reelsView').hidden)), 'closing somebody else’s reels closes them only for me');
  await phone.tap('#reelsReturn'); await phone.until(J(() => !document.querySelector('#reelsView').hidden), 'the reels again');
  await host.tap('#reelsClose');
  for (const p of [host, phone, laptop]) await p.until(J(() => document.querySelector('#reelsView').hidden && !window.__jam.audio.paused), `${p.name}: the music again`, 12000);
  check(true, 'the one who started them ends them, and the music goes on');
});

await section('YouTube', async () => {
  const { host, friends: [phone] } = await room(['Priya'], { songs: [] });
  await host.tap('#addBtn');
  await host.type('#searchInput', 'https://youtu.be/FAKEVIDEO01');
  await host.tap('#searchResults .linkcard .primary');
  await phone.until(J(() => window.__yt?.getPlayerState() === 1 && window.__yt.getCurrentTime() > 1), 'the video', 12000);
  check(true, 'a pasted link plays for everyone, no key needed');
  await wait(4000);
  check((await spread([host, phone])) < 200, 'videos stay in step', `${await spread([host, phone])} ms apart`);
  const uncovered = J(() => { const r = document.querySelector('.fake-youtube').getBoundingClientRect(); const pts = [[0.1, 0.1], [0.5, 0.5], [0.9, 0.9], [0.1, 0.9], [0.9, 0.1]]; return { ok: pts.every(([x, y]) => document.elementFromPoint(r.x + r.width * x, r.y + r.height * y)?.closest('.fake-youtube')), w: Math.round(r.width), h: Math.round(r.height) }; });
  await phone.run(J(() => window.__jam.go('room'))); await wait(500);
  let v = await phone.run(uncovered);
  check(v.ok && v.w >= 200 && v.h >= 200, 'nothing covers YouTube’s player', `${v.w} by ${v.h}`);
  await phone.tab('chat'); await wait(500);
  v = await phone.run(uncovered);
  check(v.ok && v.h >= 200, 'also with the chat open', `${v.w} by ${v.h}`);
  if (process.env.SHOTS) await phone.shot(`${process.env.SHOTS}/yt-phone-chat.png`);
  await phone.run(J(() => window.__jam.go('home'))); await wait(700);
  v = await phone.run(uncovered);
  check(v.ok && v.h >= 200, 'and it stays in view while you browse', `${v.w} by ${v.h}`);
  await phone.run(J(() => window.__jam.go('room'))); await wait(500);
  const going = J(() => window.__yt.getPlayerState() === 1 && window.__jam.S.room.playing);
  await phone.tap('.fake-youtube');
  await phone.until(J(() => window.__jam.local.stopped === 'me' && window.__yt.getPlayerState() === 2), 'the friend’s click');
  await wait(900);
  check(await host.run(going), 'a click on the video is “Just me”: it stops on that phone, and the room goes on');
  await phone.tap('.fake-youtube');
  await phone.until(J(() => !window.__jam.local.stopped && window.__yt.getPlayerState() === 1), 'and again');
  await wait(4000);
  check((await spread([host, phone])) < 200, 'a second click leads back to where the others are', `${await spread([host, phone])} ms apart`);
  await phone.tap('#playBtn');
  await host.until(J(() => window.__yt.getPlayerState() === 2 && !window.__jam.S.room.playing), 'the pause for everyone');
  await wait(1500);
  await phone.tap('#playBtn');
  await host.until(going, 'the video for everyone');
  check(true, '“Everyone” pauses the video for the whole room, and starts it again');
  await wait(1500); // (what the page does to the player itself is no click)
  // A phone that leaves the page stops its own video. That's nobody's wish for the room.
  await phone.run(J(() => { Object.defineProperty(document, 'hidden', { get: () => window.away, configurable: true }); window.away = false; setTimeout(() => { window.away = true; }, 100); document.querySelector('.fake-youtube').click(); }));
  await wait(900);
  check(await host.run(J(() => window.__yt.getPlayerState() === 1 && window.__jam.S.room.playing)), 'a video that stops because its phone went elsewhere doesn’t stop the others');
  await phone.run(J(() => { window.away = false; document.dispatchEvent(new Event('visibilitychange')); }));
  await phone.until(J(() => window.__yt.getPlayerState() === 1), 'the video going on when the phone is back');
  await wait(4000); // it catches up with the room first, and for a moment after a jump of its own a click counts as part of that
  await host.run(J(() => window.__jam.socket.emitWithAck('room:settings', { perms: { play: 'hosts' } })));
  await phone.until(J(() => window.__jam.S.room.settings.perms.play === 'hosts'), 'the rule');
  await wait(700); // (a key that has just turned into another one waits for half a second)
  await phone.tap('.fake-youtube'); await wait(700);
  check(await phone.run(J(() => window.__jam.local.stopped === 'me' && window.__yt.getPlayerState() === 2)) && await host.run(J(() => window.__yt.getPlayerState() === 1)), 'where only hosts play, a guest’s click on the video pauses it only for them', JSON.stringify([await phone.run(J(() => [window.__jam.local.stopped, window.__yt.getPlayerState(), document.hidden, window.__jam.S.room.playing])), await host.run(J(() => [window.__yt.getPlayerState(), window.__jam.S.room.playing]))]));
  await phone.tap('#noticeActions button'); await wait(800);
  await host.run(J(() => window.__jam.go('room'))); await wait(500);
  await host.tap('.fake-youtube');
  await host.until(J(() => window.__jam.local.stopped === 'me' && window.__yt.getPlayerState() === 2), 'the host’s click'); await wait(700);
  check(await phone.run(going), 'the host’s own click stops nobody else either');
  check(await phone.run(J(() => document.querySelector('#nowTag').textContent.includes('Screen on'))), 'the phone says the screen has to stay on');
});

await section('Shared from another app', async () => {
  // As a browser does it: what stands after the ? in the manifest's address gives way to what's shared.
  const { share_target: to } = await (await fetch(`${BASE}/manifest.webmanifest`)).json(), at = new URL(to.action, BASE);
  const shared = text => { at.search = new URLSearchParams({ [to.params.title]: '', [to.params.text]: text }); return at.href; };
  const p = await join('Priya', { phone: true, url: shared('Slow Rain') });
  await p.until(J(() => document.querySelector('#searchInput')?.value === 'Slow Rain' && document.querySelectorAll('#searchResults .song').length), 'the song', 15000);
  check(await p.run(J(() => document.body.dataset.view === 'search' && location.search === '')), 'a song’s name shared from another app is looked up at once');
  const q = await join('Kabir', { phone: true, url: shared('Look at this! https://soundcloud.com/someone/something?si=1') });
  await q.until(J(() => document.querySelector('#searchInput')?.value), 'the link', 15000);
  check(await q.run(J(() => document.querySelector('#searchInput').value)) === 'https://soundcloud.com/someone/something?si=1', 'from a message with a link in it, only the link is taken');
});

await section('Radio', async () => {
  const { host, friends: [phone] } = await room(['Priya'], { songs: [{ src: 'radio', ref: 'fakefakefakefakefake-0' }] });
  check((await phone.text('#timeNow')) === 'Live', 'live radio plays for everyone');
  check(await host.run(J(() => document.querySelector('#seek').disabled)), 'and can’t be wound forward');
});

await section('Guess the Song', async () => {
  const { host, friends: [phone] } = await room(['Priya']);
  await host.more('Guess the song');
  await host.tap('#gameStart');
  await phone.until(J(() => window.__jam.S.room.game?.status === 'round' && document.querySelectorAll('#gChoices button').length === 4), 'round 1');
  await phone.until(J(() => !window.__jam.audio.paused && window.__jam.audio.currentTime > 1), 'the clip');
  check(await phone.run(J(() => !document.body.innerText.includes('tone-') && document.querySelector('#nowTitle').offsetParent === null && navigator.mediaSession.metadata.title === 'Guess the Song')), 'the clip plays without giving the name away, on the lock screen too');
  await phone.tap('#gChoices button');
  await host.tap('#gChoices button:nth-child(2)');
  await phone.until(J(() => window.__jam.S.room.game.status === 'reveal' && !document.querySelector('#gAnswer').hidden), 'the reveal');
  check(await phone.run(J(() => document.querySelectorAll('#gChoices .right').length === 1 && document.querySelectorAll('#gChoices .picked').length === 1)), 'everyone answers, the right one lights up');
  await phone.until(J(() => window.__jam.S.room.game.round === 2 && window.__jam.S.room.game.status === 'round'), 'round 2', 9000);
  check(await phone.run(J(() => !document.querySelector('#gChoices button').disabled)), 'the next round starts by itself');
  await host.tab('play'); await host.tap('#gameStop'); await host.tap('dialog.confirm .danger');
  await phone.until(J(() => window.__jam.S.room.game.status === 'over' && !window.__jam.audio.paused && window.__jam.plan().item.title === 'Neon Autorickshaw'), 'the music coming back');
  check(true, 'when it ends, the music carries on from where it was');
});

await section('Voice and screen', async () => {
  const { host, friends: [laptop] } = await room(['Kabir'], { phones: false });
  for (const p of [host, laptop]) { await p.tab('people'); await p.tap('#voiceJoin'); await p.until(J(() => document.querySelector('#voiceBox').classList.contains('live')), `${p.name} on voice`); }
  await host.until(J(() => [...document.querySelectorAll('audio[data-peer]')].some(a => a.srcObject?.getAudioTracks()[0]?.readyState === 'live' && a.currentTime > 0)), 'their voice', 15000);
  check(true, 'two people hear each other');
  await host.until(J(() => document.querySelector('.person.talking')), 'the talking ring', 10000);
  check(await host.run(J(() => !window.__jam.audio.paused)), 'you can see who’s talking, and the music keeps playing');
  await host.tab('play');
  await host.tap('#shareBtn');
  check(await host.run(J(() => document.querySelector('dialog.confirm')?.textContent.includes('private'))), 'sharing a screen starts with a privacy note');
  await host.tap('dialog.confirm .primary');
  await laptop.until(J(() => document.querySelector('.screen video')?.videoWidth > 0), 'the shared screen', 15000);
  check((await laptop.text('.screen .row span')).includes('Asha is sharing'), 'friends see the shared screen live');
  await host.tap('#shareBtn');
  await wait(700);
  if (await host.run(J(() => /^Stop/.test(document.querySelector('#shareTitle').textContent)))) await host.tap('#shareBtn'); // Chrome's own bar slid in and moved the button away from the finger
  await laptop.until(J(() => !document.querySelector('.screen')), 'the end of sharing');
  check(true, 'stopping ends it for everyone');
});

await section('A shared screen, as large as it gets', async () => {
  const wide = `navigator.mediaDevices.getDisplayMedia = async () => { const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 }), x = c.getContext('2d'); let n = 0; setInterval(() => { x.fillStyle = n++ % 2 ? '#fff' : '#eef'; x.fillRect(0, 0, 1280, 720); }, 60); return c.captureStream(20); };`;
  const host = await join('Asha', { before: wide });
  await host.tap('#startBtn'); await host.until(J(() => window.__jam.S.roomCode), 'the room');
  const url = `${BASE}/?room=${await code(host)}`, phone = await join('Priya', { phone: true, url }), laptop = await join('Dev', { url });
  for (const p of [phone, laptop]) { await p.tap('#joinGo'); await p.until(J(() => window.__jam.S.roomCode), 'the room'); }
  await host.run(J(() => document.querySelector('#shareBtn').click())); await host.tap('dialog.confirm .primary');
  for (const p of [phone, laptop]) await p.until(J(() => document.querySelector('.screen video')?.videoWidth > 0), 'the shared screen', 15000);
  // How large the picture itself is on the glass, long side first.
  const size = J(() => { const v = document.querySelector('.screen video'), k = Math.min(v.offsetWidth / v.videoWidth, v.offsetHeight / v.videoHeight), z = Number(/scale\(([\d.]+)/.exec(v.style.transform)?.[1] || 1); return { long: Math.round(v.videoWidth * k * z), zoom: z, turned: document.querySelector('.screen').classList.contains('turned'), big: document.querySelector('.screen').classList.contains('big'), w: innerWidth, h: innerHeight }; });
  const small = await phone.run(size);
  check(Math.abs(small.long - small.w) <= 1, 'on a phone it’s as wide as the phone', `${small.long} of ${small.w}`);
  await phone.tap('.screen video'); await phone.until(J(() => document.querySelector('.screen.big.turned, .screen.big') && !document.querySelector('.now').contains(document.querySelector('.screen'))), 'the big view'); await wait(1200);
  const large = await phone.run(size);
  check(large.big && large.long > small.long * 1.7 && (large.turned || large.w > large.h), 'a tap on it turns it on its side, and it fills the phone', `${small.long} long before, ${large.long} now`);
  const touch = (type, ...points) => phone.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const [mx, my] = [large.w / 2, large.h / 2];
  await touch('touchStart', [mx, my - 40], [mx, my + 40]); for (const d of [60, 90, 120]) { await touch('touchMove', [mx, my - d], [mx, my + d]); await wait(40); } await touch('touchEnd'); await wait(100);
  const near = await phone.run(size);
  check(Math.abs(near.zoom - 3) < 0.3, 'two fingers make it larger still', `${near.zoom} times`);
  await wait(400); for (let i = 0; i < 2; i++) { await touch('touchStart', [mx, my]); await touch('touchEnd'); await wait(60); } await wait(100);
  check((await phone.run(size)).zoom === 1, 'and a double tap shows all of it again');
  await phone.run(J(() => history.back())); await wait(700);
  const after = await phone.run(size), going = await phone.run(J(async () => { const v = document.querySelector('.screen video'), t = v.currentTime; await new Promise(r => setTimeout(r, 700)); return v.currentTime > t + 0.3 && !!window.__jam.S.roomCode && !document.querySelector('.app').inert && !document.fullscreenElement; }));
  check(!after.big && after.long === small.long && going, 'the phone’s back button leads back into the room, and the picture goes on');
  await laptop.tap('.screen .row .btn[aria-label$="big view"]'); await laptop.until(J(() => document.querySelector('.screen.big')), 'the big view'); await wait(700);
  const full = await laptop.run(size);
  check(!full.turned && (full.long === full.w || full.long > full.h * 1.7), 'on a laptop “Big view” fills the whole screen', `${full.long} of ${full.w}`);
  await laptop.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await laptop.until(J(() => !document.querySelector('.screen.big') && document.querySelector('.stage .screen')), 'Escape');
  await phone.tap('.screen .row .btn[aria-label$="big view"]'); await phone.until(J(() => document.querySelector('.screen.big')), 'the big view');
  await host.run(J(() => document.querySelector('#shareBtn').click()));
  await phone.until(J(() => !document.querySelector('.screen') && !document.querySelector('.app').inert && !document.fullscreenElement && document.body.dataset.view === 'room' && !history.state?.big), 'the room, when sharing ends');
  check(true, 'when the sharing ends, whoever was in the big view is back in the room');
});

await section('A video in a window of its own, with the app', async () => {
  // The window itself is part of the Android app (tests/android). Here it's about what the room's page asks for, and when.
  const asks = `window.__intents = []; navigation.addEventListener('navigate', e => { if (e.destination.url.startsWith('intent:')) { window.__intents.push(e.destination.url); e.preventDefault(); } });`;
  const { host, friends: [phone, laptop] } = await room(['Priya', 'Dev'], { songs: [] });
  const code_ = await code(host), KEEP = 'Keep this video if I switch apps';
  const labels = async p => { await p.tab('play'); const all = await p.run(J(() => [...document.querySelectorAll('#moreBox button b')].map(b => b.textContent))); if (await p.run(J(() => document.body.classList.contains('sheet')))) { await p.run(J(() => history.back())); await wait(350); } return all; };
  await phone.quit(); everyone.splice(everyone.indexOf(phone), 1);
  // As the app opens a friend's link: its version is in the address, and the link leads on to the room.
  const app = await join('Priya', { phone: true, url: `${BASE}/r/${code_}?app=70600`, before: asks });
  await app.tap('#joinGo'); await app.until(J(() => window.__jam.S.roomCode), 'the room');
  const old = await join('Zoya', { phone: true, url: `${BASE}/?room=${code_}&app=70510`, before: asks });
  await old.tap('#joinGo'); await old.until(J(() => window.__jam.S.roomCode), 'the room');
  await add(host, [song(4)], 'now'); await playing(app);
  check(!(await labels(app)).includes(KEEP), 'a song that plays with the phone locked needs no window');
  await add(host, [{ src: 'youtube', ref: 'FAKEVIDEO00' }], 'now');
  await app.until(J(() => window.__yt?.getPlayerState() === 1 && window.__yt.getCurrentTime() > 1), 'the video', 12000);
  const three = [await labels(app), await labels(old), await labels(laptop)].map(l => l.includes(KEEP));
  check(three.join() === 'true,false,false', 'a video has it under “More”, but only in an app that can do it', three.join());
  await menu(app, KEEP);
  const [asked] = await app.run(J(() => window.__intents)), said = /^intent:\/\/watch\?([^#]+)#Intent;scheme=humtaal;package=me\.sumitlabs\.humtaal;end$/.exec(asked || ''), q = new URLSearchParams(said?.[1]);
  const off = Number(q.get('t')) + (Date.now() - Number(q.get('now'))) / 1000 - await host.run(J(() => window.__yt.getCurrentTime()));
  check(q.get('v') === 'FAKEVIDEO00' && Math.abs(off) < 0.5, 'one tap opens the window with this video, at the second the room is on', `${Math.round(off * 1000)} ms off`);
  check(await app.run(J(() => window.__jam.local.stopped === 'me' && window.__yt.getPlayerState() !== 1)) && await host.run(J(() => window.__jam.S.room.playing && window.__yt.getPlayerState() === 1)), 'the page is quiet on this phone only, and the room plays on');
  await app.tap('#noticeActions button');
  await app.until(J(() => window.__yt.getPlayerState() === 1), 'the video in the room');
  check((await app.run(J(() => window.__intents.slice(1)))).join() === 'intent://watch?close=1#Intent;scheme=humtaal;package=me.sumitlabs.humtaal;end', '“Join back in” closes the window');
  await wait(4000);
  check((await spread([host, app])) < 200, 'and the video goes on where everyone is', `${await spread([host, app])} ms apart`);
  await add(host, [song(4)], 'now'); await playing(app); await playing(old);
  for (const p of [app, old]) { await p.run(J(() => window.__jam.audio.pause())); await p.until(J(() => window.__jam.local.stopped), 'a pause for one'); await p.tap('#noticeActions button'); await playing(p); }
  check((await app.run(J(() => window.__intents.length))) === 2 && (await old.run(J(() => window.__intents.length))) === 0, 'where no window is open, nothing is asked of the app');
});

await section('A phone’s screen, shared with the app', async () => {
  // The real app is tested on a virtual phone (tests/android). Here a page stands in for it and speaks the same language.
  const like = `delete MediaDevices.prototype.getDisplayMedia; navigator.getInstalledRelatedApps = async () => []; window.__intent = ''; navigation.addEventListener('navigate', e => { if (e.destination.url.startsWith('intent:')) { window.__intent = e.destination.url; e.preventDefault(); } });`;
  const phone = await join('Priya', { phone: true, before: like });
  await phone.tap('#startBtn');
  await phone.until(J(() => window.__jam.S.roomCode), 'a room');
  await add(phone, [song(4), song(9)], 'now'); await playing(phone);
  const laptop = await join('Kabir', { url: `${BASE}/?room=${await code(phone)}` });
  await laptop.tap('#joinGo'); await playing(laptop);
  const button = async p => { if (!await p.run(J(() => document.querySelector('#shareBtn').offsetParent !== null))) await p.tab('play'); await p.tap('#shareBtn'); };
  await button(phone);
  await phone.until(J(() => document.querySelector('dialog.confirm')?.textContent.includes('app for Android can')), 'why a browser can’t');
  await phone.tap('dialog.confirm .primary');
  check(await phone.run(J(() => !window.__intent)), 'without the app, a phone says what’s needed');
  await phone.run(J(() => sessionStorage.setItem('jam:app', '1'))); // as when the page was opened by the app
  await menu(phone, 'Share your screen');
  await phone.until(J(() => window.__intent), 'the app being asked');
  const intent = await phone.run(J(() => window.__intent)), ticket = decodeURIComponent(/^intent:\/\/screen\?ticket=([^#]+)#Intent;scheme=humtaal;package=me\.sumitlabs\.humtaal;end$/.exec(intent)?.[1] || '');
  check(!!ticket && await laptop.run(J(() => !window.__jam.S.room.sharerId)), 'with the app, one tap hands it a ticket. Nothing is shown yet');
  const app = await join('App', {});
  await app.tap('#codeInput'); // (a page may only make sounds once somebody has touched it)
  const came = await app.run(J(async t => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 360, height: 780 }), x = canvas.getContext('2d');
    setInterval(() => { x.fillStyle = `hsl(${(Date.now() / 10) % 360} 80% 50%)`; x.fillRect(0, 0, 360, 780); }, 40);
    const stream = canvas.captureStream(20), viewers = new Map();
    // One tone on the left and another on the right, as in a film.
    const sound = new AudioContext(), sides = sound.createChannelMerger(2), out = sound.createMediaStreamDestination();
    [500, 900].forEach((hz, side) => { const o = sound.createOscillator(); o.frequency.value = hz; o.connect(sides, 0, side); o.start(); });
    sides.connect(out);
    stream.addTrack(out.stream.getAudioTracks()[0]);
    const connect = () => {
      const socket = window.io({ path: '/api/socket-io', addTrailingSlash: false, transports: ['websocket'], forceNew: true, reconnection: false });
      socket.on('screen:end', e => { window.__app.ended = e.why; });
      socket.on('rtc:signal', async ({ from, data }) => {
        if (data.kind === 'answer') return viewers.get(from).setRemoteDescription(data.sdp);
        if (data.kind === 'ice') return viewers.get(from)?.addIceCandidate(data.candidate);
        if (window.__app.lose-- > 0) return; // the phone has no signal at this very moment
        viewers.get(from)?.close();
        const pc = new RTCPeerConnection(), say = d => window.__app.socket.emit('rtc:signal', { to: from, data: d });
        viewers.set(from, pc); window.__app.asked++;
        stream.getTracks().forEach(track => pc.addTrack(track, stream));
        pc.onicecandidate = e => e.candidate && say({ kind: 'ice', candidate: e.candidate });
        await pc.setLocalDescription(await pc.createOffer());
        say({ kind: 'offer', sdp: pc.localDescription });
      });
      return socket;
    };
    window.__app = { socket: connect(), connect, ended: '', asked: 0, lose: 1 };
    const look = await window.__app.socket.emitWithAck('screen:look', { ticket: t }), r = await window.__app.socket.emitWithAck('screen:join', { ticket: t });
    window.__app.pass = r.pass;
    return { look, ok: r.ok };
  }), ticket);
  check(came.ok && came.look.name === 'Priya' && came.look.others === 1 && came.look.room.includes('Priya'), 'the app learns which room will see it, and comes in', `${came.look.room}, ${came.look.others} other person`);
  await laptop.until(J(() => document.querySelector('.screen video')?.videoHeight > 0), 'the phone’s screen', 15000);
  check(await laptop.run(J(() => { const v = document.querySelector('.screen video'); return v.videoHeight > v.videoWidth && document.querySelector('.screen .row span').textContent === 'Priya is sharing their screen'; })), 'friends see the phone’s screen, upright, with her name, even if the first try is lost');
  const heard = await laptop.run(J(async () => {
    const x = new AudioContext(), split = x.createChannelSplitter(2);
    x.createMediaStreamSource(document.querySelector('.screen video').srcObject).connect(split);
    const ears = [0, 1].map(side => { const a = x.createAnalyser(); a.fftSize = 8192; a.smoothingTimeConstant = 0; split.connect(a, side); return a; });
    const loudest = a => { const bins = new Float32Array(a.frequencyBinCount); a.getFloatFrequencyData(bins); const top = bins.indexOf(Math.max(...bins)); return Math.round((top * x.sampleRate) / a.fftSize); };
    for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 250)); const hz = ears.map(loudest); if (i === 19 || (Math.abs(hz[0] - 500) < 15 && Math.abs(hz[1] - 900) < 15)) return hz; }
  }));
  check(Math.abs(heard[0] - 500) < 15 && Math.abs(heard[1] - 900) < 15, 'and hear its sound in stereo', `${heard[0]} Hz on the left, ${heard[1]} on the right`);
  await phone.until(J(() => /^Stop/.test(document.querySelector('#shareTitle').textContent)), 'the button to stop');
  check(await phone.run(J(() => /your phone now/.test(document.querySelector('#shareText').textContent) && !document.querySelector('.screen'))) && await app.run(J(() => window.__app.asked === 1)), 'her own page says so, and doesn’t watch itself');
  await laptop.tab('play');
  check(await laptop.run(J(() => document.querySelector('#shareBtn').disabled && document.querySelector('#shareText').textContent === 'Priya is sharing now')), 'one at a time: the others see whose screen it is');
  // The app's connection breaks and comes back: the picture stays.
  const same = await app.run(J(async () => { const old = window.__app.socket; old.io.engine.close(); window.__app.socket = window.__app.connect(); return (await window.__app.socket.emitWithAck('screen:join', { pass: window.__app.pass })).ok; }));
  const at = await laptop.run(J(() => document.querySelector('.screen video').currentTime));
  await wait(1500);
  check(same && await laptop.run(J(t0 => document.querySelector('.screen video')?.currentTime > t0 + 0.7), at), 'the app’s connection breaks and comes back: nobody notices');
  await phone.tap('#shareBtn');
  await laptop.until(J(() => !document.querySelector('.screen')), 'the end of sharing');
  check(await app.run(J(() => window.__app.ended === 'page')), 'stopping on the page ends it, in the app too');
});

await section('A radio show', async () => {
  const { host, friends: [phone, laptop] } = await room(['Priya', 'Kabir'], { songs: [song(4), song(9), song(2)] });
  await host.run(J(() => window.__jam.socket.emitWithAck('room:settings', { repeat: 'all' })));
  await menu(host, 'Go on air');
  await host.tap('dialog.confirm .primary');
  await phone.until(J(() => !document.querySelector('#onAir').hidden && document.querySelector('#airText').textContent === 'Asha'), 'the lamp');
  const hears = (p, n = 1) => until(() => p.run(J(k => [...document.querySelectorAll('audio[data-speaker]')].filter(a => a.srcObject?.getAudioTracks()[0]?.readyState === 'live' && !a.paused).length >= k), n), { what: `${p.name} hearing ${n}`, timeout: 15000 });
  await hears(phone); await hears(laptop);
  check(true, 'the host talks and everyone hears it, without joining anything or giving a microphone');
  // Chrome's pretend microphone beeps: the music must dip under it, and come back when it's muted.
  await laptop.until(J(() => window.__jam.audio.volume < 0.35), 'the music dipping', 8000);
  check(await laptop.run(J(() => document.querySelector('#onAir').classList.contains('talk'))), 'the music dips while someone talks');
  if (process.env.SHOTS) { await phone.shot(`${process.env.SHOTS}/show-phone.png`); await host.shot(`${process.env.SHOTS}/show-laptop.png`); }
  await host.tap('#airMute');
  await laptop.until(J(() => window.__jam.audio.volume > 0.95), 'the music coming back', 8000);
  check(true, 'and comes back when they stop');
  await phone.tap('#airAsk');
  await host.until(J(() => document.querySelector('.knock')?.textContent.includes('wants to speak')), 'the raised hand');
  check(await phone.run(J(() => !document.querySelector('.knock'))), 'a listener asks to speak');
  await host.tap('.knock .primary');
  await phone.until(J(() => document.querySelector('.knock')?.textContent.includes('puts you on air')), 'the invitation');
  await phone.tap('.knock .primary');
  await laptop.until(J(() => window.__jam.S.room.show.air.length === 2), 'two on air');
  await hears(laptop, 2); await hears(host);
  check(true, 'let in, they’re heard by everyone, the host included');
  await phone.tap('#airLeave');
  await laptop.until(J(() => window.__jam.S.room.show.air.length === 1 && document.querySelectorAll('audio[data-speaker]').length === 1), 'one on air');
  await menu(host, 'End the show');
  await host.tap('dialog.confirm .primary');
  await laptop.until(J(() => document.querySelector('#onAir').hidden && !document.querySelector('audio[data-speaker]')), 'the end');
  check((await laptop.run(J(() => !window.__jam.audio.paused))), 'the show ends, the music plays on');
});

await section('Going on air from far away', async () => {
  const slow = await slowLine(PORT + 3, PORT, 150);
  try {
    const host = await join('Asha', { url: `http://localhost:${PORT + 3}` });
    await host.tap('#startBtn');
    await host.until(J(() => window.__jam.S.roomCode), 'a room');
    await add(host, [song(4), song(9)], 'now'); await playing(host);
    const c = await code(host), laptop = await join('Kabir', { url: `${BASE}/?room=${c}` });
    await laptop.tap('#joinGo'); await playing(laptop);
    // A lively room: news keeps coming in, also between the microphone opening and the server's yes.
    const lively = await voiceOnly('Dev');
    await lively.join(c);
    let on = true;
    const news = (async () => { for (let i = 0; on; i++) { lively.socket.emit('presence:status', { status: i % 2 ? 'listening' : 'pocket' }); await wait(40); } })();
    await menu(host, 'Go on air');
    await host.tap('dialog.confirm .primary');
    await laptop.until(J(() => [...document.querySelectorAll('audio[data-speaker]')].some(a => !a.paused && a.currentTime > 0.3)), 'the voice', 8000);
    on = false; await news; lively.close();
    check(await host.run(J(() => !document.querySelector('#airMute').hidden)), 'news that arrives while the server says yes doesn’t switch the microphone off');
  } finally { slow.close(); }
});

await section('Earbuds on a phone', async () => {
  const pretend = readFileSync(new URL('./pretend-phone.js', import.meta.url), 'utf8');
  const { host, code: c } = await room();
  const phone = await join('Priya', { phone: true, url: `${BASE}/?room=${c}`, before: pretend });
  const music = J(() => window.__phone.music()), voices = J(() => window.__phone.voices());
  const both = async (where, what, timeout = 9000) => { await phone.until(`() => window.__phone.music() === '${where}' && window.__phone.voices() === '${where}' && !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.2`, what, timeout); return true; };
  await phone.tap('#joinGo'); await playing(phone);
  await phone.run(J(() => window.__phone.connect()));
  await host.tab('people'); await host.tap('#voiceJoin'); await wait(400);
  await phone.tab('people'); await phone.tap('#voiceJoin');
  check(await both('earbuds', 'voice and music in the earbuds', 15000), 'on voice with Bluetooth earbuds, you hear your friend and the music');
  check(await phone.run(J(() => !window.__phone.calling && /full sound/.test(document.querySelector('#voiceNote').textContent) && !document.querySelector('#voiceNote').hidden)), 'the phone doesn’t switch to call quality, and says which microphone it uses');
  await wait(1200);
  await phone.run(J(() => { const s = document.querySelector('#voiceMic'); s.value = [...s.options].find(o => /Earbuds/.test(o.textContent)).value; s.dispatchEvent(new Event('change')); }));
  check(await both('earbuds, as a call', 'both on the call link'), 'choosing the earbuds’ own microphone still plays both, in call quality');
  await phone.tap('#voiceLeave');
  await phone.until(J(() => window.__phone.music() === 'earbuds'), 'the music back on the music link', 6000);
  check(await phone.run(music) === 'earbuds', 'after leaving voice the music has its full sound again');
  await phone.run(J(() => window.__phone.disconnect()));
  await phone.tap('#voiceJoin');
  await both('loudspeaker', 'both on the loudspeaker', 15000);
  check(await phone.run(J(() => window.__phone.calling)), 'without earbuds, echo cancelling is on');
  await phone.run(J(() => window.__phone.connect()));
  check(await both('earbuds', 'both moving to the earbuds', 12000), 'earbuds connected in the middle of a talk get both, too');
  await phone.run(J(() => window.__phone.disconnect()));
  await both('loudspeaker', 'both moving back', 12000);
  await phone.tap('#voiceLeave'); await wait(1200);
  check(await phone.run(music) === 'loudspeaker' && await phone.run(voices) === '', 'and taking them out brings both back to the phone');

  // Earbuds we can't recognise, while a friend's shared screen makes a sound, too.
  await phone.run(J(() => {
    const c = new AudioContext(), way = c.createMediaStreamDestination(), tone = c.createOscillator(), screen = document.createElement('video');
    tone.connect(way); tone.start(); document.body.append(screen); screen.id = 'aScreen'; screen.srcObject = way.stream; return screen.play();
  }));
  for (const [what, how] of [['under a name nobody knows', () => { window.__phone.rename('Airdopes 141'); window.__phone.connect(); }], ['in a browser that hides the names', () => { window.__phone.nameless = true; window.__phone.connect(); }]]) {
    await phone.run(how);
    await phone.tap('#voiceJoin');
    await phone.until(J(() => [...document.querySelectorAll('audio[data-peer]')].some(a => !a.paused && a.currentTime > 0.2)), 'the friend’s voice', 15000);
    check(await both('earbuds, as a call', 'everything on the call link'), `earbuds ${what}: you hear your friend, a shared screen and the music`);
    await phone.tap('#voiceLeave');
    await phone.until(J(() => window.__phone.music() === 'earbuds' && window.__phone.voices() === 'earbuds'), 'the music link again', 6000);
    await phone.run(J(() => window.__phone.disconnect()));
  }
  await phone.run(J(() => { document.querySelector('#aScreen').remove(); window.__phone.nameless = false; window.__phone.rename('Bluetooth headset'); }));

  // A way out that broke without a word: the button in “Listening on this device”, and pausing and playing.
  await phone.run(J(() => { window.__phone.connect(); window.__phone.lose(); }));
  await phone.run(J(() => document.querySelector('#soundAgain').click()));
  await phone.until(J(() => window.__phone.music() === 'earbuds'), 'sound after “Start the sound again”', 5000);
  await phone.run(J(() => window.__phone.lose()));
  await phone.run(J(() => history.back())); await wait(500); // (the sheet closes, the big keys are there again)
  await phone.tap('#playBtn'); await wait(400); await phone.tap('#playBtn');
  await phone.until(J(() => window.__phone.music() === 'earbuds' && !window.__jam.audio.paused), 'sound after pausing and playing', 5000);
  check(true, 'silent for no reason: “Start the sound again” helps, and so does pausing and playing');

  // Slow earbuds: over half a second until a sound comes out.
  await phone.run(J(() => { window.__phone.late = 0.6; window.__phone.jumps = 0; }));
  await wait(11000);
  const slow = await phone.run(J(() => ({ jumps: window.__phone.jumps, drift: Math.abs(window.__jam.syncInfo().drift) })));
  check(slow.jumps <= 3 && slow.drift < 60, 'slow earbuds settle instead of jumping on and on', `${slow.jumps} jumps, ${slow.drift} ms from the room`);
});
await section('On a slow connection', async () => {
  const { host, code: c } = await room([], { songs: [song(4), song(1), song(3)] });
  music.slow = 900; // each song takes this long to answer
  try {
    const phone = await join('Priya', { phone: true, url: `${BASE}/?room=${c}`, before: 'window.__jumps = 0; document.addEventListener("seeking", () => window.__jumps++, true);' });
    await phone.tap('#joinGo'); await playing(phone);
    await phone.until(J(() => window.__jam.syncInfo().ready), 'the next song on the phone', 20000);
    await wait(3500);
    const joined = await phone.run(J(() => Math.abs(window.__jam.syncInfo().drift)));
    check(joined < 80, 'someone who joins on slow internet catches up with the room', `${joined} ms from it`);
    await host.run(J(() => window.__jam.socket.emitWithAck('player:seek', { position: 24 }).then(() => {})));
    await phone.until(J(() => window.__jam.plan().item.ref === 'fake1' && !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.5), 'the next song', 15000);
    const off = await phone.run(J(() => { window.__jumps = 0; return window.__jam.syncInfo().drift; }));
    await wait(3500);
    const jumps = await phone.run(J(() => window.__jumps));
    check(Math.abs(off) < 80 && !jumps, 'and the next song starts on time: a slow download teaches the phone nothing wrong', `${off} ms from the room, ${jumps} jumps`);
  } finally { music.slow = 0; }
});
await section('On air with earbuds', async () => {
  const pretend = readFileSync(new URL('./pretend-phone.js', import.meta.url), 'utf8');
  const host = await join('Asha', { phone: true, before: pretend });
  await host.tap('#startBtn');
  await host.until(J(() => window.__jam.S.roomCode), 'a room');
  await host.run(J(() => window.__phone.connect()));
  await add(host, [song(4), song(9)], 'now'); await playing(host);
  await menu(host, 'Go on air');
  await host.tap('dialog.confirm .primary');
  await host.until(J(() => window.__jam.S.room.show && window.__phone.music() === 'earbuds' && !window.__jam.audio.paused), 'the music while on air', 9000);
  await wait(1200);
  check(await host.run(J(() => window.__phone.music() === 'earbuds' && !window.__phone.calling)), 'hosts with Bluetooth earbuds hear the music while they’re on air');
});
await section('Voice after a lost signal', async () => {
  const { host, friends: [laptop] } = await room(['Rohan'], { phones: false });
  for (const p of [host, laptop]) { await p.tab('people'); await p.tap('#voiceJoin'); await p.until(J(() => document.querySelector('#voiceBox').classList.contains('live')), `${p.name} on voice`, 15000); }
  const hears = J(() => [...document.querySelectorAll('audio[data-peer]')].some(a => a.srcObject?.getAudioTracks()[0]?.readyState === 'live' && a.currentTime > 0.2));
  await host.until(hears, 'their voice', 15000);
  await laptop.run(J(() => { window.__jam.socket.io.engine.close(); }));
  await laptop.until(J(() => window.__jam.connected() && window.__jam.S.myId === window.__jam.socket.id && window.__jam.S.room.voice.includes(window.__jam.socket.id)), 'being back on voice', 15000);
  await wait(500);
  for (const p of [host, laptop]) await p.until(hears, `${p.name} hearing the other again`, 15000);
  check(true, 'voice comes back by itself after a lost signal');
  check(await host.run(J(() => window.__jam.S.room.users.length === 2 && !/Rohan left/.test(document.querySelector('#messages').textContent))), 'and nobody is told they left');
});

await section('Waking the live server', async () => {
  // The website is up (a CDN always is), but the free live server is asleep.
  const { createServer } = await import('node:http');
  const { readFileSync } = await import('node:fs');
  const LIVE = `http://localhost:${PORT + 11}`, types = { js: 'text/javascript', css: 'text/css', html: 'text/html', woff2: 'font/woff2', json: 'application/json' };
  const site = createServer(async (req, res) => {
    const file = req.url.split('?')[0];
    if (file.startsWith('/api/')) { const r = await fetch(BASE + req.url); res.setHeader('content-type', 'application/json'); return res.end(await r.text()); }
    try {
      const body = readFileSync(`dist${file === '/' ? '/jam.html' : file}`);
      res.setHeader('content-type', types[file.split('.').pop()] || (file === '/' ? 'text/html' : 'application/octet-stream'));
      res.end(file === '/' ? body.toString().replace('name="jam-live-url" content=""', `name="jam-live-url" content="${LIVE}"`) : body);
    } catch { res.statusCode = 404; res.end(); }
  }).listen(PORT + 10);
  const p = await join('Asha', { url: `http://localhost:${PORT + 10}`, phone: true });
  const pill = J(() => !document.querySelector('#wakePill').hidden), hears = J(() => !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.5), says = async () => `${await p.text('#wakeTitle')}. ${await p.text('#wakeText')}`;
  // A name, Start, and the live server is asleep: the website finds a song meanwhile, so there's music before there's a room.
  await p.tap('#startBtn');
  await p.until(pill, 'the waking pill');
  await p.until(hears, 'a song, before there’s a room');
  check(/^Playing “.+”\. Your room is opening$/.test(await says()) && !(await p.run(J(() => !!window.__jam.S.roomCode || !!document.querySelector('dialog[open]')))), '“Start” with the live server asleep: a song plays already, and nothing stands in the way', await says());
  check(await p.run(J(() => { const r = document.querySelector('#wakePill').getBoundingClientRect(), h = document.querySelector('#f-room h1').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= h.top; })), 'the words about it stand above the headline');
  await p.tap('#wakeCancel');
  await wait(300);
  check(await p.run(J(() => document.querySelector('#wakePill').hidden && window.__jam.audio.paused && !window.__jam.S.roomCode && !document.querySelector('#startBtn').disabled)), 'it can be called off');
  // Or somebody taps a song.
  await p.run(J(() => window.__jam.go('search')));
  await p.until(J(() => document.querySelectorAll('.strip .card .hit').length > 4), 'shelves, with the live server asleep');
  const tapped = await p.run(J(() => document.querySelector('.strip .card b').textContent));
  await p.tap('.strip .card .hit');
  await p.until(pill, 'the pill again');
  await p.until(hears, 'the song');
  check((await p.text('#wakeTitle')) === `Playing “${tapped}”`, 'a tapped song plays just the same', await says());
  await p.run(J(() => window.__jam.go('library'))); await wait(400);
  check(await p.run(J(() => document.body.dataset.view === 'library' && !window.__jam.audio.paused)), 'people can look around meanwhile');
  await p.tap('#wakeCancel'); await wait(300);
  await p.run(J(() => window.__jam.go('home'))); await wait(400);
  await p.tap('#startBtn');
  await p.until(pill, 'the pill once more');
  await p.until(hears, 'a song again');
  await wait(2500);
  const rough = await p.run(J(() => { const a = window.__jam.audio; window.__cuts = []; for (const k of ['pause', 'emptied', 'seeking']) a.addEventListener(k, () => window.__cuts.push(`${k} ${a.currentTime.toFixed(1)}`)); return a.currentTime; }));
  const live = await startServer(PORT + 11, { ...serverEnv, SITE_URL: `http://localhost:${PORT + 10}` });
  await p.until(J(() => !!window.__jam.S.roomCode && window.__jam.S.room.media && !!window.__jam.position()), 'the room', 30000);
  await wait(2500);
  const after = await p.run(J(() => ({ cuts: window.__cuts, at: window.__jam.audio.currentTime, room: window.__jam.position(), pill: document.querySelector('#wakePill').hidden, title: document.querySelector('#nowTitle').textContent, view: document.body.dataset.view })));
  check(after.pill && after.view === 'room' && after.title.length > 0 && Math.abs(after.at - after.room) < 0.15 && after.at > rough, 'when it’s up, the room opens around the song, at the same place', `“${after.title}”, song ${after.at.toFixed(2)} s, room ${after.room.toFixed(2)} s`);
  check(!after.cuts.some(c => /pause|emptied/.test(c)), 'and nobody hears a break', after.cuts.join(', '));
  p.errors = p.errors.filter(e => !/ERR_CONNECTION_REFUSED|WebSocket connection/.test(e)); // that was the sleeping server
  await live.stop(); site.close();
});

await section('Room settings', async () => {
  const { host, friends: [phone] } = await room(['Priya']);
  await menu(host, 'Room settings');
  await host.type('#setName', 'Rooftop <Radio>');
  await host.run(J(() => { document.querySelector('#setPocket').checked = true; document.querySelector('[data-perm="chat"]').checked = false; document.querySelector('input[name=theme][value=ocean]').click(); }));
  await host.tap('#settingsSave');
  await phone.until(J(() => document.querySelector('#roomName').textContent === 'Rooftop <Radio>'), 'the new name');
  check(await phone.run(J(() => document.querySelector('#chatInput').disabled)), 'name and permissions change for everyone at once');
  const live = J(() => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--live').trim(); x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); });
  const [r, g, b] = await phone.run(live), theirs = await host.run(live);
  check(b > g && g > r && b - r > 60 && theirs.join() === `${r},${g},${b}`, 'and the room’s colour: blue, on both', `${r}, ${g}, ${b}`);
  check((await add(host, [{ src: 'youtube', ref: 'FAKEVIDEO00' }])).reason === 'pocket', 'a pocket room keeps to songs that play with the phone locked');
  await menu(phone, 'Settings');
  check(await phone.run(J(() => document.querySelector('.host-part').hidden && !document.querySelector('.mine-part').hidden)), 'guests see only their own settings');
  await phone.tap('#settingsDialog [data-close]');
  await host.tab('people');
  await host.tap('#peopleList li:nth-child(2) .icon');
  await host.run(J(() => [...document.querySelectorAll('.menu button')].find(b => b.textContent === 'Remove from the room').click()));
  await host.tap('dialog.confirm .danger');
  await phone.until(J(() => !window.__jam.S.roomCode && document.body.dataset.view === 'home'), 'being removed');
  check((await phone.text('#toast')).includes('Asha removed you'), 'a removed guest is told, and lands on Home');
});

await section('The first song of a room', async () => {
  const { host: p, code: c } = await room([], { hostPhone: true, songs: [] });
  check(await p.run(J(() => !!window.__jam.S.room.media)), 'a new room begins with a song, without anybody searching for one', await p.text('#nowTitle'));
  // A video is on, nothing else waits, and then the host wants only songs that play with the phone locked.
  await p.run(J(() => window.__jam.socket.emitWithAck('room:settings', { autoplay: false }))); await add(p, [{ src: 'youtube', ref: 'FAKEVIDEO00' }], 'now');
  await p.until(J(() => window.__jam.S.room.media?.src === 'youtube' && !window.__jam.S.room.auto.length), 'the video');
  await p.run(J(() => window.__jam.socket.emitWithAck('room:settings', { source: 'audio' }))); await p.until(J(() => window.__jam.S.room.media?.src === 'audius' && window.__jam.S.room.playing), 'a song in its place');
  check(true, 'and when a room becomes a Pocket room in the middle of a video, a song takes its place: no silence');
  // A song that was only on a friend's phone, and the friend goes, with nothing else waiting: now it's silent.
  await silence(p, c);
  check((await p.text('#nowTitle')) === 'Pick the next song', 'a room that has gone silent asks for the next song', await p.text('#nowTitle'));
  // Whoever is invited before there's music sees who's there, in their own light: no made-up cover, no large letters.
  const friend = await join('Kabir', { phone: true, url: `${BASE}/r/${c}` }), door = J(() => ({ cover: document.querySelectorAll('#joinCover .pic').length, light: document.querySelectorAll('#joinLight .wash').length, lit: document.querySelectorAll('#joinBars .seat:not(.me):not(.dim)').length, says: document.querySelector('#joinLine').textContent }));
  await friend.until(J(() => document.querySelector('#joinLine')?.textContent.startsWith('No music yet.') && document.querySelector('.join .seat:not(.me)') && document.querySelectorAll('#joinLight .wash').length === 1), 'the invite'); await wait(400);
  const quiet = await friend.run(door);
  check(quiet.cover === 0 && quiet.light === 1 && quiet.lit === 1, 'the invite to a silent room shows who’s there, in their own light', JSON.stringify(quiet));
  const press = (title, which) => p.run(J((t, w) => { const li = [...document.querySelectorAll('#searchResults .song')].find(x => x.querySelector('b')?.textContent === t); document.querySelectorAll('.pressme').forEach(x => x.classList.remove('pressme')); li.querySelector(w).classList.add('pressme'); }), title, which).then(() => p.tap('.pressme'));
  await p.tap('#addBtn'); await p.type('#searchInput', 'marigold'); await p.until(() => [...document.querySelectorAll('#searchResults .song')].some(x => x.querySelector('b')?.textContent === 'Marigold'), 'the song');
  await press('Marigold', '.hit'); await playing(p);
  check(await p.run(J(() => document.body.dataset.view === 'room' && document.querySelector('#nowTitle').textContent === 'Marigold')), 'whoever ends the silence is taken to the room, to see it light up');
  await friend.open(`${BASE}/r/${c}`); await friend.until(J(() => document.querySelector('#joinLine')?.textContent.startsWith('Playing Marigold')), 'the invite again'); await friend.until(J(() => document.querySelector('#joinCover .pic')), 'the cover');
  check((await friend.run(door)).cover === 1, 'and with music, the song’s cover');
  await p.tap('#addBtn'); await p.type('#searchInput', 'neon'); await p.until(() => [...document.querySelectorAll('#searchResults .song')].some(x => x.querySelector('b')?.textContent === 'Neon Autorickshaw'), 'the next song');
  await press('Neon Autorickshaw', '.acts .icon'); await p.until(J(() => window.__jam.S.room.queue.length === 1), 'the song in the line'); await wait(500);
  check(await p.run(J(() => document.body.dataset.view === 'search')), 'adding with + leaves you in the search, for the next one');
});

await section('A song that comes with the link', async () => {
  const { host, code: c } = await room([], { hostPhone: true, songs: [] });
  await silence(host, c);
  const by = async (name, ref) => { const p = await join(name, { phone: true, url: `${BASE}/r/${c}?song=audius.${ref}` }); await p.until(J(() => document.querySelector('#joinDialog')?.open && !document.querySelector('#joinGo').disabled), 'the invite'); await p.tap('#joinGo'); await playing(p); return p; };
  const kabir = await by('Kabir', 'fake2'); await playing(host);
  const both = await Promise.all([host, kabir].map(p => p.text('#nowTitle')));
  check(both.join() === 'Marigold,Marigold', 'whoever comes by a link into a silent room brings its song along: both hear it, and nobody had to search', both.join(', '));
  const meera = await by('Meera', 'fake9'); await host.until(J(() => window.__jam.S.room.queue.length === 1), 'the song of the second link');
  const now = await meera.run(J(() => ({ on: window.__jam.S.room.media.title, next: window.__jam.S.room.queue.map(q => `${q.title} by ${q.by}`).join(), address: location.search })));
  check(now.on === 'Marigold' && now.next === 'Copper Wire by Meera', 'with music on, a link’s song only waits its turn', JSON.stringify(now));
  await meera.open(await meera.run(J(() => location.href))); await meera.until(J(() => !!window.__jam.S.roomCode), 'the room again'); await wait(500);
  check(!now.address.includes('song') && await host.run(J(() => window.__jam.S.room.queue.length === 1)), 'and comes only once, also after a refresh', now.address);
});

await section('Around the first screen', async () => {
  // Whoever you are, nobody else there has your figure.
  const p = await join('Asha', { phone: true, face: '💗' }), drawn = J(() => [...document.querySelectorAll('.f-room .f-who img')].map(i => new URL(i.src).pathname.split('/').pop())), twins = [];
  const look = async (i, face) => {
    const all = await p.run(drawn), me = all.filter(x => x.startsWith('me-'));
    if (all.length !== 5 || me.join() !== `me-${i + 1}.webp` || all.includes(`who-${i + 1}.webp`) || new Set(all).size !== 5) twins.push(`${face} ${all.join(' ')}`);
  };
  for (const [i, face] of ['💗', '💚', '❤️', '🧡', '💜', '💙', '🤍', '🩵'].entries()) {
    await you(p); await p.tap('#youMe'); await p.until(J(() => document.querySelector('#meDialog').open), 'their name and light');
    await p.tap(`#faceGrid [data-face="${face}"]`); await p.tap('#meSave'); await p.until(J(() => !document.querySelector('#meDialog').open), 'it being kept');
    await look(i, face);
  }
  check(!twins.length, 'in each of the eight lights you’re the only one of your kind in the first room', twins.join(' | '));
  await p.open(`${BASE}/jam`); await look(7, 'next time');
  check(!twins.length, 'the next time as well', twins.join(' | '));
  await you(p);
  await p.run(J(() => [...document.querySelectorAll('#youRows button')].find(b => b.querySelector('b').textContent === 'Settings').setAttribute('data-wanted', ''))); await p.tap('#youRows [data-wanted]');
  await p.until(J(() => document.querySelector('#settingsDialog').open), 'the settings');
  check(await p.run(J(() => document.querySelector('#settingsDialog h2').textContent === 'Settings' && document.querySelector('.host-part').hidden && !document.querySelector('.mine-part').hidden && !document.querySelector('#settingsDialog .owner-only')?.offsetParent)), 'outside a room the settings are your own, and nothing about a room', await p.text('#settingsDialog h2'));
});

await section('What a phone is told once', async () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', icon = "Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => true });";
  // An Android phone, a while after its first song.
  const a = await join('Asha', { phone: true, sheet: true }), went = [];
  await a.tap('#startBtn'); await playing(a); const from = Date.now();
  // Meanwhile an iPhone, opened from an icon on its Home Screen, and one in Safari.
  const i = await join('Priya', { phone: true, agent: IPHONE, before: icon }), safari = await join('Kabir', { phone: true, agent: IPHONE }), note = J(() => document.querySelector('.f-room .f-note').textContent);
  check((await i.run(note)) === 'Open in Safari. A home-screen icon stops between songs.' && !(await safari.run(note)).includes('Safari'), 'an iPhone that opens OneMeet from an icon reads one line before anything plays; in Safari there’s nothing to say', await i.run(note));
  i.on('Page.frameRequestedNavigation', e => went.push(e.url)); await i.run(J(() => { navigator.clipboard.writeText = async t => { window.__copied = t; }; }));
  await i.tap('.f-room .to-safari');
  await i.until(J(() => document.querySelector('.f-room .f-note').textContent === 'The link is copied. Paste it in Safari.'), 'the other way', 5000);
  check(went[0]?.startsWith(`x-safari-${BASE}`) && (await i.run(J(() => window.__copied))).startsWith(BASE), 'a tap asks for Safari, and where that doesn’t work the link is copied already', went[0]);
  await a.until(J(() => document.querySelector('#lockDialog').open), 'the sheet', 20000);
  const sheet = await a.run(J(() => ({ title: document.querySelector('#lockTitle').textContent, rows: [...document.querySelectorAll('#lockDialog b')].map(b => b.textContent).join(', '), how: document.querySelector('#lockHow').textContent, key: !document.querySelector('#lockOpen').hidden, playing: !window.__jam.audio.paused })));
  check(Date.now() - from > 10000 && sheet.title === 'Lock your phone. The music goes on.' && sheet.rows === 'Lock-screen controls, Unrestricted battery' && /Apps, Chrome, Battery, Unrestricted/.test(sheet.how) && !sheet.key && sheet.playing, 'an Android phone that has heard some music gets one sheet: the lock screen’s controls, and the battery', JSON.stringify(sheet));
  await a.tap('#lockDone'); await a.open(await a.run(J(() => location.href)));
  await a.until(J(() => !document.querySelector('#notice').hidden && document.querySelector('#noticeActions button')), 'the tap to listen'); await a.tap('#noticeActions button'); await playing(a); const again = Date.now();
  // In the Android app the battery's page is one tap away. An app from before 9.0.0 can't do that.
  const b = await join('Meera', { phone: true, url: `${BASE}/?app=90000` }), asked = []; b.on('Page.frameRequestedNavigation', e => asked.push(e.url));
  const fromOptions = async version => {
    await b.run(J(v => localStorage.setItem('jam:appversion', v)), version); await b.more('Listening options');
    if (!await b.run(J(() => document.querySelector('#lockHelp').open))) await b.tap('#lockHelp summary');
    await b.tap('#lockHint'); await b.until(J(() => document.querySelector('#lockDialog').open), 'the sheet, asked for');
    return b.run(J(() => ({ key: !document.querySelector('#lockOpen').hidden, how: document.querySelector('#lockHow').textContent })));
  };
  await b.tap('#startBtn'); await playing(b);
  check(await b.run(J(() => localStorage.getItem('jam:appversion'))) === '90000', 'the app says which one it is, in the address');
  const old = await fromOptions('80000'); await b.tap('#lockDone');
  check(!old.key && old.how.includes('In your phone’s settings'), 'the listening options lead to the same sheet, and in an older app it says where the setting is', old.how);
  const app = await fromOptions('90000'); await b.tap('#lockOpen'); await wait(300);
  check(app.key && app.how.includes('under Battery, choose Unrestricted') && asked.at(-1) === 'intent://battery#Intent;scheme=humtaal;package=me.sumitlabs.humtaal;end', 'from 9.0.0 on, one key there opens the battery’s page', asked.at(-1));
  await wait(Math.max(0, 13500 - (Date.now() - again)));
  check(await a.run(J(() => !document.querySelector('#lockDialog').open && !window.__jam.audio.paused && localStorage.getItem('jam:lock') === '1')), 'and nobody is told a second time');
});

await section('Getting around on a phone', async () => {
  const { host: p } = await room([], { hostPhone: true });
  await p.drag('.now-text', -300);
  check(await p.run(J(() => document.body.classList.contains('sheet'))), 'the sheet pulls up');
  await p.run(J(() => history.back())); await wait(500);
  check(await p.run(J(() => !document.body.classList.contains('sheet') && document.body.dataset.view === 'room')), 'the back button closes it');
  await p.drag('.now-text', -300); await wait(300); await p.drag('#sideGrab', 420);
  check(await p.run(J(() => !document.body.classList.contains('sheet'))), 'and it pulls down again');
  await p.run(J(() => history.back())); await wait(600);
  check(await p.run(J(() => { const m = document.querySelector('#mini').getBoundingClientRect(); return document.body.dataset.view === 'home' && m.height >= 44 && m.top > innerHeight * 0.66 && m.bottom <= innerHeight && !document.querySelector('.f-room .f-pill')?.offsetParent && !window.__jam.audio.paused; })), 'back again shows the first screen, with the song where the name was typed, and the music still on');
  await p.tap('#miniPlay'); await p.until(J(() => window.__jam.local.stopped === 'me' && window.__jam.audio.paused && window.__jam.S.room.playing), 'a pause for this phone').catch(() => {});
  check(await p.run(J(() => window.__jam.audio.paused && document.querySelector('#miniBy').textContent === 'Paused just for you')), 'its key is “Just me”', await p.text('#miniBy'));
  await p.tap('#miniPlay'); await playing(p);
  await p.tap('#miniOpen'); await wait(500);
  await p.tap('#likeBtn');
  await p.run(J(() => window.__jam.go('library'))); await wait(300);
  check((await p.text('#libBody')).includes('1 song'), 'a liked song is in the library');
  await p.open(await p.run(J(() => location.href)));
  await p.until(J(() => window.__jam.S.roomCode && document.body.dataset.view === 'room'), 'coming back after a refresh');
  await p.until(J(() => !document.querySelector('#notice').hidden && document.querySelector('#noticeActions button')?.textContent === 'Jump back in' && document.querySelector('#notice').classList.contains('jump')), 'the tap to listen');
  check(true, 'a refresh returns to the room; the browser wants one tap for sound');
  await p.tap('#noticeActions button');
  await playing(p);
  check(true, 'and one tap is enough');
  const name = await p.run(J(() => window.__jam.S.room.name));
  await p.run(J(() => { window.__jam.go('home'); document.querySelector('#f-air').scrollIntoView({ behavior: 'instant' }); })); await wait(300); await p.run(J(() => window.__jam.go('room'))); await wait(300); // (they had looked at the fourth scene)
  await p.more('Leave room');
  await p.until(J(() => document.querySelector('#recapDialog').open && !window.__jam.S.roomCode && window.__jam.audio.paused), 'the picture of the night, outside');
  await wait(900);
  const end = await p.run(J(() => { const c = document.querySelector('#recapCanvas'), x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, shades = new Set(); for (let i = 0; i < x.length; i += 4 * 997) shades.add(`${x[i] >> 4},${x[i + 1] >> 4},${x[i + 2] >> 4}`); return { title: document.querySelector('#recapTitle').textContent, size: [c.width, c.height].join(' x '), shades: shades.size, keys: [...document.querySelectorAll('#recapDialog .dlg-body button, #recapDialog .dlg-foot button')].filter(b => b.offsetParent).map(b => b.innerText.trim()), says: c.getAttribute('aria-label') || '' }; }));
  check(end.title === `You left ${name}` && end.size === '1080 x 1350' && end.shades > 8 && end.keys.join() === 'Share', 'whoever leaves gets one picture of the night, and one key: “Share”', JSON.stringify(end));
  await p.tap('#recapDialog [data-close]'); await wait(300);
  check(await p.run(J(() => document.querySelector('#front').dataset.scene === 'room' && document.querySelector('#f-scenes').scrollTop < 2)), 'behind it is the first screen, where it begins');
  await you(p);
  check((await p.run(J(() => document.querySelector('#roomCards').children.length))) === 1, 'and the room stands behind “You”, as a way back');
});

await section('Dance floor', async () => {
  const { host, friends: [phone], code: c } = await room(['Priya'], { songs: [song(4), song(9)] });
  const crowd = [];
  for (const [n, f] of [['Kabir', '🧡'], ['Meera', '💜'], ['Dev', '🐸'], ['Zoya', '🩵'], ['Ishaan', '💚'], ['Nila', '💙'], ['Rohan', '']]) { const p = await voiceOnly(n); await p.join(c, { face: f }); crowd.push(p); }
  // Nine people are more than a phone is wide.
  await phone.until(J(() => document.querySelector('#row .row-more')?.textContent === '+3' && document.querySelectorAll('#row .seat').length === 6), 'the last place');
  await phone.tap('#row .row-more');
  await phone.until(J(() => document.body.classList.contains('sheet') && document.querySelector('#tab-people').getAttribute('aria-selected') === 'true' && document.querySelectorAll('#peopleList .person').length === 9), 'all of them');
  check(true, 'where there are more people than places, the last place says how many, and opens the list'); await sheetDown(phone);
  await menu(host, 'Dance floor');
  await host.until(J(() => document.querySelectorAll('.dancer').length === 9), 'everyone on the floor');
  await menu(phone, 'Dance floor');
  await phone.until(J(() => document.querySelectorAll('.dancer').length === 9), 'the floor on a phone');
  const shut = J(() => { const k = document.querySelector('#playBtn'); k.focus(); return document.querySelector('.app').inert && document.activeElement !== k; });
  check(await phone.run(shut) && await host.run(shut), 'while the floor fills the screen, nothing under it can be reached by key');
  check(await phone.run(J(() => document.querySelector('.dancer.dj').textContent.includes('Asha'))), 'everyone in the room is on the floor, and you see whose song is on');
  const steps = J(() => { const a = document.querySelector('.fig').getAnimations().find(x => x.effect.getTiming().iterations === Infinity); return a ? { bar: a.effect.getTiming().duration, at: a.currentTime / a.effect.getTiming().duration % 1, song: (window.__jam.audio.currentTime * 1000) / a.effect.getTiming().duration % 1 } : null; });
  const beats = await Promise.all([host, phone].map(p => p.run(steps)));
  check(beats.every(b => b && Math.abs(b.bar - 240000 / 104) < 1), 'they dance to the song’s own tempo', beats.map(b => `${Math.round(b?.bar / 4)} ms a beat`).join(', '));
  await phone.run(J(() => { const r = document.querySelector('#floorPeople').getBoundingClientRect(); document.querySelector('#floorPeople').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.x + r.width * 0.25, clientY: r.y + r.height * 0.9 })); }));
  const where = J(() => { const d = document.querySelector('.dancer.me')?.textContent === 'You' && window.__jam.S.myName === 'Priya' ? document.querySelector('.dancer.me') : [...document.querySelectorAll('.dancer')].find(x => x.textContent.includes('Priya')); return [Number(d.style.getPropertyValue('--x')), Number(d.style.getPropertyValue('--y'))].map(Math.round).join(); });
  await until(async () => (await host.run(where)) === '25,90', { what: 'Priya walking' });
  check((await phone.run(where)) === '25,90', 'a tap on the floor walks you there, on every screen');
  await phone.tap('#floorMoves button:nth-child(5)');
  await host.until(J(() => [...document.querySelectorAll('.dancer.arms')].some(d => d.textContent.includes('Priya'))), 'the move');
  crowd[0].ask('chat:send', { text: 'this song!!' });
  crowd[1].socket.emit('react', { emoji: '🔥' });
  await host.until(J(() => document.querySelector('.dancer .line')?.textContent === 'this song!!'), 'the speech bubble');
  check(true, 'moves, messages and reactions show on the person who made them');
  await wait(700);
  if (process.env.SHOTS) { await host.shot(`${process.env.SHOTS}/floor-laptop.png`); await phone.shot(`${process.env.SHOTS}/floor-phone.png`); }
  await add(host, [{ src: 'youtube', ref: 'FAKEVIDEO00' }], 'now');
  await phone.until(J(() => document.querySelector('#floorView').hidden && window.__jam.deck() === 'youtube'), 'the floor making way');
  check(await host.run(J(() => document.querySelector('#floorView').hidden && !document.querySelector('.app').inert)), 'a YouTube video is never covered: the floor makes way for it');
  crowd.forEach(p => p.close());
});

await section('Big screen', async () => {
  const { host } = await room(['Priya']);
  await host.run(J(() => document.querySelector('#likeBtn').focus())); await host.key('b');
  await host.until(J(() => !document.querySelector('#big').hidden && document.querySelector('#bigQr svg')), 'the big screen');
  check((await host.text('#bigTitle')) === 'Neon Autorickshaw' && (await host.run(J(() => document.querySelectorAll('#bigFaces .seat').length))) === 2, 'a party screen with the song, everybody’s light and a QR code');
  await host.tap('#bigClose');
  check(await host.run(J(() => document.querySelector('#big').hidden && !document.querySelector('.app').inert && document.activeElement.id === 'likeBtn')), 'and when it closes, the keyboard is where it was');
});

await section('A jam without internet', async () => {
  // Both visited before, so the service worker has the app. Then the server disappears, and everything else with it.
  const host = await join('Asha', { face: '💗', phone: true, before: liked([0]) }), friend = await join('Priya', { phone: true });
  for (const p of [host, friend]) await p.until(J(async () => (await caches.keys()).length > 0 && !!(await caches.match(document.querySelector('meta[name="jam-offline"]').content)) && !!navigator.serviceWorker.controller), `${p.name}: the app being kept`, 20000);
  const wavs = [0, 5].map(i => path.join(tmpdir(), `Offline Song ${i}.wav`));
  for (const [i, f] of wavs.entries()) writeFileSync(f, Buffer.from(await (await fetch(`${music.url}/tone-${[0, 5][i]}.mp3`)).arrayBuffer()));
  await server.stop();
  try {
    // A camera that sees whatever is on the other phone's screen: its picture is drawn from the other page's code.
    const camera = J(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 640, height: 640 }), x = c.getContext('2d');
      window.__see = null;
      // (the other phone on a dark table, its screen dark, and the code on it in its white frame)
      setInterval(() => { x.fillStyle = '#3a342c'; x.fillRect(0, 0, 640, 640); x.fillStyle = '#111'; x.fillRect(150, 40, 340, 560); if (window.__see) { x.fillStyle = '#fff'; x.fillRect(155, 135, 330, 330); x.drawImage(window.__see, 175, 155, 290, 290); } }, 80);
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async o => (o.video ? c.captureStream(15) : real(o));
    });
    const see = async (eye, screen) => {
      const svg = await screen.run(J(() => { const s = document.querySelector('#offQr svg').cloneNode(true); s.setAttribute('width', 400); s.setAttribute('height', 400); return new XMLSerializer().serializeToString(s); }));
      await eye.run(J(s => new Promise(done => { const i = new Image(); i.onload = () => { window.__see = i; done(); }; i.src = `data:image/svg+xml,${encodeURIComponent(s)}`; })), svg);
    };
    for (const p of [host, friend]) { await p.open(`${BASE}/jam`); await p.run(camera); }
    check(await host.run(J(() => !window.__jam.socket.connected && !!document.querySelector('#frontOffline'))), 'with no server and no internet, the app still opens');
    // Three taps: this, "Start on this phone", and "Now scan theirs".
    await host.tap('#frontOffline');
    check(/Songs must already be on the phones\./.test(await host.text('#offlineDialog [data-step="intro"]')), 'it says that the songs must already be on the phones', (await host.text('#offlineDialog [data-step="intro"] p')).replace(/\s+/g, ' '));
    await host.tap('#offStart');
    await host.until(J(() => window.__jam.S.offline && window.__jam.S.roomCode && !document.querySelector('[data-step="show"]').hidden), 'the host’s code', 15000);
    if (process.env.SHOTS) await host.shot(`${process.env.SHOTS}/offline-code.png`);
    await friend.tap('#frontOffline'); await friend.tap('#offJoin');
    await friend.until(J(() => !document.querySelector('[data-step="scan"]').hidden), 'the camera');
    await see(friend, host);
    await friend.until(J(() => !document.querySelector('[data-step="show"]').hidden), 'the friend’s code', 12000);
    await host.tap('#offNext');
    await see(host, friend);
    await friend.until(J(() => window.__jam.S.offline && window.__jam.S.roomCode), 'being in the room', 20000);
    await host.until(J(() => window.__jam.S.room.users.length === 2 && !document.querySelector('#offlineDialog').open), 'two people');
    check((await code(host)) === await code(friend), 'three taps and two scans, and a friend is in the room that lives on the host’s phone');
    // A song she only liked isn't on her phone: it can't play here, and that's said.
    await host.run(J(() => window.__jam.go('library'))); await wait(400);
    await host.tap('#libBody .rows li:first-child .hit'); await host.tap('#libBody .song .hit');
    await host.until(J(() => /isn’t on this phone/.test(document.querySelector('#toast').textContent)), 'the reason');
    check(!(await host.run(J(() => window.__jam.S.room.media))), 'a song that isn’t on the phone is named, and why it can’t play', await host.text('#toast'));
    await host.run(J(() => window.__jam.go('room'))); await wait(400);
    // One more phone, and the wrong code: the jam goes on with the two who are in it.
    await host.tap('#inviteBtn');
    await host.until(J(() => document.querySelector('#offlineDialog').open && !document.querySelector('[data-step="show"]').hidden), 'a code for one more phone', 15000);
    await see(host, host); await host.tap('#offNext');
    await host.until(J(() => /That wasn’t the right code/.test(document.querySelector('#offError').textContent)), 'the wrong code being noticed', 15000);
    check(await host.run(J(() => !document.querySelector('[data-step="show"]').hidden && window.__jam.S.offline && window.__jam.S.room.users.length === 2)), 'a try that doesn’t work says what went wrong, and the jam goes on', await host.text('#offError'));
    await host.tap('#offlineDialog [data-close]'); await host.run(J(() => { window.__see = null; }));
    await host.send('DOM.enable');
    const { root } = await host.send('DOM.getDocument'), { nodeId } = await host.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#filePicker' });
    await host.send('DOM.setFileInputFiles', { nodeId, files: wavs });
    await playing(host); await playing(friend);
    await wait(3000);
    const ms = await spread([host, friend]);
    check(ms < 60, 'songs go from phone to phone and play in step', `${ms} ms apart`);
    await friend.tab('chat'); await friend.type('#chatInput', 'no bars, still music'); await friend.tap('#chatSend');
    await host.until(J(() => [...document.querySelectorAll('.m-text')].some(m => m.textContent.includes('no bars'))), 'the message');
    await friend.run(J(() => history.back())); await wait(500);
    await friend.react('🔥');
    await host.until(J(() => document.querySelector('.pin')), 'the pin');
    check(true, 'chat, reactions and pins work as always');
    await host.run(J(() => window.__jam.socket.emitWithAck('media:next')));
    await friend.until(J(() => window.__jam.plan().item?.title === 'Offline Song 5' && window.__jam.audio.currentTime > 0.6), 'the next song', 20000);
    check(true, 'and so does the queue');
    await pickFiles(host, ownSongs(30, 'Hostel'));
    await friend.until(J(() => window.__jam.S.room.queue.length === 30), 'thirty more songs', 40000);
    await friend.tab('queue');
    await friend.until(J(() => { const near = [...document.querySelectorAll('#queueList .cover img')].filter(i => i.getBoundingClientRect().top < innerHeight); return near.length > 3 && near.every(i => i.naturalWidth > 0); }), 'their covers', 15000);
    check(true, 'thirty more songs at once arrive too, with their covers');
    if (process.env.SHOTS) await friend.shot(`${process.env.SHOTS}/offline-room.png`);
    await host.run(J(() => { window.__jam.socket.emit('room:leave', {}); }));
  } finally { server = await startServer(PORT, serverEnv); }
});

await section('Server restart', async () => {
  const { host, friends: [phone] } = await room(['Priya'], { songs: [song(4), song(9), song(7)] });
  await add(phone, [song(2)]);
  await server.stop();
  await phone.until(J(() => document.body.classList.contains('offline')), 'noticing');
  check(await phone.run(J(() => !window.__jam.audio.paused && document.querySelector('#noticeText').textContent.startsWith('No connection. The music keeps going'))), 'the music plays on without a server, and says so');
  await wait(1500);
  server = await startServer(PORT, serverEnv);
  for (const p of [host, phone]) await p.until(J(() => window.__jam.connected() && !document.body.classList.contains('offline')), `${p.name} coming back`, 20000);
  await wait(2500);
  const r = await phone.run(J(() => ({ people: window.__jam.S.room.users.length, queue: window.__jam.S.room.queue.map(q => q.title), playing: !window.__jam.audio.paused })));
  check(r.people === 2 && r.queue.length === 3 && r.playing, 'after a restart everyone is back in the same room with the same queue', r.queue.join(', '));
  check((await spread([host, phone])) < 100, 'still in step', `${await spread([host, phone])} ms apart`);
  check(await host.run(J(() => window.__jam.S.role === 'owner')), 'and the host is still the host');
});

await chrome.stop();
await server.stop().catch(() => {});
if (line) line.close();
music.close(); shop.close();
if (accounts) await accounts.stop();
desk.close();
console.log(failed ? `\n${failed} failed, ${passed} passed` : `\nAll ${passed} checks passed`);
process.exit(failed ? 1 : 0);

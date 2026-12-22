// The real site, with real music from the real internet, in real Chrome. Run it after a deploy; GitHub does it
// when this file changes, or when you start "Live site" under Actions.
//   xvfb-run -a node tests/browser/live.mjs https://sumit-labs.me [folder for pictures]
import { mkdirSync } from 'node:fs';
import { startChrome } from './chrome.mjs';
import { until, wait } from '../helpers.mjs';

const SITE = (process.argv[2] || 'https://sumit-labs.me').replace(/\/+$/, ''), out = process.argv[3] || '';
if (out) mkdirSync(out, { recursive: true });
let failed = 0;
const check = (ok, label, note = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${note !== '' ? ` (${note})` : ''}`); if (!ok) failed++; return ok; };
const json = async path => (await fetch(SITE + path)).json();
const shot = (p, name) => out && p.shot(`${out}/${name}.png`);
const playing = () => { const j = window.__jam; return j.S.room && !j.audio.paused && j.audio.currentTime > 0.4 && !j.syncInfo().hush; };
const look = () => { const j = window.__jam, i = j.plan()?.item; return { hidden: document.hidden, song: i?.title, id: i?.id, t: j.audio.currentTime, playing: !j.audio.paused, blob: j.audio.src.startsWith('blob:'), drift: j.syncInfo().drift, ready: j.syncInfo().ready, gaps: window.__gaps }; };
const startedAt = () => performance.timeOrigin + performance.now() - window.__jam.audio.currentTime * 1000;
const send = (p, event, payload) => p.run((e, x) => new Promise(r => window.__jam.socket.timeout(15000).emit(e, x, (err, a) => r(err ? { ok: false, error: 'no answer' } : a))), event, payload);

const chrome = await startChrome({ internet: true });
try {
  // ---------- the servers ----------
  let ready = await json('/readyz');
  for (let i = 0; i < 12 && !ready.ok; i++) { await wait(10000); ready = await json('/readyz'); } // it may have been asleep
  check(ready.ok, 'the website reaches the live server', `${ready.live?.ms ?? '?'} ms${ready.live?.why ? `, ${ready.live.why}` : ''}`);
  const src = await json('/api/sources');
  check(src.songs?.first?.ok && src.songs.first.loadsEarly, 'Audius songs answer and can load early', `${src.songs?.count} songs, ${src.songs?.first?.ms} ms`);
  check(src.bollywood?.first?.ok, 'Bollywood radio answers', `${src.bollywood?.count} stations`);

  // ---------- a first visit on a phone ----------
  const t0 = Date.now();
  const phone = await chrome.tab(SITE, { before: "localStorage.setItem('jam:name','Priya')" });
  await phone.until(() => document.querySelectorAll('.strip .card .hit').length > 12, 'shelves', 30000);
  check(true, 'Home fills with music', `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await wait(4000);
  const shelves = await phone.run(() => [...document.querySelectorAll('#shelves .shelf')].map(s => `${s.querySelector('h2').textContent}: ${s.querySelectorAll('.card').length}`));
  console.log(`     ${shelves.join(' | ')}`);
  const covers = await phone.run(() => { const all = [...document.querySelectorAll('#shelves .strip')].slice(0, 3).flatMap(s => [...s.querySelectorAll('img')].slice(0, 4)); return { all: all.length, ok: all.filter(i => i.naturalWidth > 0).length }; });
  check(covers.ok >= covers.all * 0.7, 'covers load', `${covers.ok} of ${covers.all} in view`);
  await shot(phone, 'home');

  const t1 = Date.now();
  await phone.tap('#shelves .shelf .card .hit');
  await phone.until(playing, 'music', 130000);
  check(true, 'one tap on a song: a room, with real music', `${((Date.now() - t1) / 1000).toFixed(1)} s to first sound`);
  await wait(2500);
  await shot(phone, 'room');
  const code = await phone.run(() => window.__jam.S.roomCode);

  // ---------- a friend joins by link ----------
  const t2 = Date.now();
  const friend = await chrome.person(`${SITE}/?room=${code}`, { name: 'Rohan', face: '🐼' });
  await friend.tap('#joinGo');
  await friend.until(playing, 'the friend’s music', 30000);
  check(true, 'a friend joins by link and hears it', `${((Date.now() - t2) / 1000).toFixed(1)} s including opening the page`);
  await wait(6000);
  const apart = [];
  for (let i = 0; i < 5; i++) { const [a, b] = await Promise.all([phone.run(startedAt), friend.run(startedAt)]); apart.push(Math.abs(a - b)); await wait(700); }
  const middle = Math.round(apart.sort((a, b) => a - b)[2]);
  check(middle < 120, 'both hear the same moment', `${middle} ms apart`);
  await friend.tap('#tab-chat'); await friend.type('#chatInput', 'can you hear this too?'); await friend.key('Enter');
  await phone.until(() => /can you hear this too/.test(document.querySelector('#messages').textContent), 'the message', 8000);
  check(true, 'chat arrives');
  await wait(500);
  await shot(friend, 'laptop');
  const page = await (await fetch(`${SITE}/r/${code}`)).text();
  check(/Join “/.test(page) && /Playing now/.test(page), 'the invite link previews the room', (/<title>([^<]*)/.exec(page) || [])[1]);

  // ---------- the phone is locked ----------
  await phone.run(() => {
    const a = window.__jam.audio, w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 50)'])));
    let last = a.currentTime, at = performance.now(), quiet = 0;
    window.__gaps = [];
    w.onmessage = () => { const n = a.currentTime, t = performance.now(); if (a.paused || n === last) quiet += t - at; else { if (quiet > 120) window.__gaps.push(Math.round(quiet)); quiet = 0; } last = n; at = t; };
  });
  const other = await chrome.tab('about:blank');
  await other.show();
  await wait(8000);
  let s = await phone.run(look);
  check(s.hidden && s.playing, 'with the phone locked, the music plays on');
  await until(async () => (await phone.run(look)).ready, { what: 'the next song to load early', timeout: 90000 });
  check(true, 'the next real song is already on the phone');
  const length = await phone.run(() => window.__jam.S.room.media.duration), before = s.id;
  await phone.run(() => { window.__gaps.length = 0; });
  await send(phone, 'player:seek', { position: length - 8 });
  await until(async () => { const x = await phone.run(look); return x.id !== before && x.playing && x.t > 2; }, { what: 'the next song', timeout: 30000 });
  await wait(1500);
  s = await phone.run(look);
  check(s.hidden && s.blob, `the next song starts by itself, still locked: ${s.song}`, `${s.gaps.length ? `${s.gaps.join(', ')} ms of silence` : 'no silence over 120 ms'}, drift ${s.drift} ms`);

  // ---------- radio ----------
  const { items } = await json('/api/browse?shelf=radio:bollywood');
  const heard = [];
  for (const station of items.slice(0, 5)) {
    await send(phone, 'song:add', { track: { src: 'radio', ref: station.ref }, mode: 'now' });
    const ok = await until(async () => { const x = await phone.run(look); return x.song === station.title && x.playing && x.t > 0.3; }, { what: station.title, timeout: 15000 }).then(() => true, () => false);
    heard.push(`${station.title}${ok ? '' : ' (silent)'}`);
  }
  check(heard.filter(h => !h.endsWith('(silent)')).length >= 3, 'live radio plays on a locked phone', heard.join(', '));

  await phone.show();
  await wait(1500);
  await shot(phone, 'radio');
  check((await phone.run(look)).playing || heard.at(-1).endsWith('(silent)'), 'unlocked again: still playing');
  await send(phone, 'room:end', {});
  check(!phone.errors.length && !friend.errors.length, 'no errors on the pages', [...phone.errors, ...friend.errors].join(' | ').slice(0, 400));
} catch (e) { console.error(e); failed++; } finally { await chrome.stop(); }
console.log(failed ? `\n${failed} problem(s)` : '\nThe live site works');
process.exit(failed ? 1 : 0);

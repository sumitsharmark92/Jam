// The real site, with real music from the real internet, in real Chrome. Run it after a deploy; GitHub does it
// when this file changes, or when you start "Live site" under Actions.
//   xvfb-run -a node tests/browser/live.mjs https://sumit-labs.me [folder for pictures]
// Where everyone needs an account, it makes some for this visit and deletes them at the end (see live-people.mjs).
//   ONLY=accounts in front of it looks only at accounts: a minute instead of ten. Good for right after setting them up
//   ONLY=friends looks only at what people do together: friends, a guest, a radio show, earbuds, the dance floor
//   ONLY=rest TIMES=9 repeats just the second half, for something that fails now and then
//   ONLY=wake, after 15 quiet minutes, sees what the first visitor sees while the free live server wakes up
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startChrome } from './chrome.mjs';
import { comesAndGoes, setUpRight, throwawayPeople } from './live-people.mjs';
import { together, tune, withoutInternet } from './live-together.mjs';
import { person, until, wait } from '../helpers.mjs';

const SITE = (process.argv[2] || 'https://sumit-labs.me').replace(/\/+$/, ''), out = process.argv[3] || '';
if (out) mkdirSync(out, { recursive: true });
let failed = 0;
const check = (ok, label, note = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${note !== '' ? ` (${note})` : ''}`); if (!ok) failed++; return ok; };
const json = async path => (await fetch(SITE + path)).json();
async function shot(p, name) {
  if (out) await p.shot(`${out}/${name}.png`);
  if (!process.env.PICTURES_IN_LOG) return; // small copies in the log, for reading a run without downloading it
  const data = await p.picture({ format: 'jpeg', quality: 62 });
  for (let i = 0; i < data.length; i += 4000) console.log(`PICTURE ${name} ${i / 4000} ${data.slice(i, i + 4000)}`);
}
const playing = () => { const j = window.__jam; return j.S.room && !j.audio.paused && j.audio.currentTime > 0.4 && !j.syncInfo().hush; };
const look = () => { const j = window.__jam, i = j.plan()?.item; return { hidden: document.hidden, song: i?.title, id: i?.id, t: j.audio.currentTime, playing: !j.audio.paused, blob: j.audio.src.startsWith('blob:'), drift: j.syncInfo().drift, ready: j.syncInfo().ready, gaps: window.__gaps }; };
const startedAt = () => performance.timeOrigin + performance.now() - window.__jam.audio.currentTime * 1000;
const send = (p, event, payload) => p.run((e, x) => new Promise(r => window.__jam.socket.timeout(15000).emit(e, x, (err, a) => r(err ? { ok: false, error: 'no answer' } : a))), event, payload);

const people = await throwawayPeople(SITE), signedIn = async (name, face) => (people ? people.before(name || 'Guest', face) : '');
// Each window is somebody's own phone or computer, so one never covers another. (A phone is locked here by another tab in front.)
const chrome = await startChrome({ internet: true, args: ['--disable-backgrounding-occluded-windows'] }), pages = [], open = chrome.person;
// "from" is when their page was opened: making an account for them first doesn't count
chrome.person = async (url, { stranger = !url.startsWith(SITE), before = '', ...o } = {}) => { const who = stranger ? '' : await signedIn(o.name, o.face), from = Date.now(), p = await open(url, { ...o, before: `${before};${who}` }); p.from = from; pages.push(p); return p; };
/** What each open page looks like and knows, when something went wrong. */
async function lookAround() {
  for (const [i, p] of pages.entries()) {
    const now = await p.run(() => JSON.stringify({ view: document.body.dataset.view, room: !!window.__jam?.S.roomCode, connected: window.__jam?.connected?.(), socket: window.__jam?.socket.connected, toast: document.querySelector('#toast')?.textContent, note: document.querySelector('#noticeText')?.textContent, says: document.querySelector('#homeError')?.textContent, starting: document.querySelector('#startBtn')?.disabled, open: [...document.querySelectorAll('dialog[open]')].map(d => d.id || d.className) })).catch(() => '');
    if (now) { console.log(`     page ${i}: ${now} ${p.errors.join(' | ').slice(0, 300)}`); await p.send('Page.bringToFront').catch(() => {}); await shot(p, `fail-${i}`).catch(() => {}); }
  }
}
const ref = t => ({ src: t.src, ref: t.ref, title: t.title, author: t.author });
/** Friends, a guest, a radio show, earbuds and the dance floor. */
async function withFriends() {
  const { items } = await json('/api/browse?shelf=trending'), long = items.filter(t => t.duration > 100 && t.duration < 300).slice(10, 13);
  await together({ chrome, site: SITE, check, shot, songs: (long.length ? long : items.slice(0, 3)).map(ref) }); // the pretend music on a test computer is short
}
/** Things to do together, then a jam with the internet switched off. */
async function rest() {
  const song = path.join(tmpdir(), 'Tune.wav');
  await withFriends();
  writeFileSync(song, tune());
  await withoutInternet({ site: SITE, check, shot, files: [song] });
}
/** Are accounts set up as they should be, and does everything about them work for somebody new? */
async function accounts() {
  const live = /<meta name="jam-live-url" content="([^"]*)"/.exec(await (await fetch(SITE)).text())?.[1] || SITE;
  await setUpRight({ site: SITE, live, people, check });
  await comesAndGoes({ site: SITE, chrome, people, check, playing });
}
/** The first visitor after a quiet spell: one tap on Start, and a song while their room opens. */
async function firstVisitor() {
  const p = await chrome.person(`${SITE}/jam`, { name: 'Asha', phone: true }), seconds = () => ((Date.now() - p.from) / 1000).toFixed(0);
  await p.until(() => window.__jam && document.querySelector('#startBtn').disabled === false, 'the first screen', 30000);
  await p.tap('#startBtn');
  const told = await until(() => p.run(() => !document.querySelector('#wakePill').hidden), { what: 'the waking message', timeout: 5000 }).then(() => true, () => false);
  if (told) {
    check(true, 'the live server is asleep, and the page says it’s waking up', `after ${seconds()} s`);
    const song = await until(() => p.run(() => { const j = window.__jam; return !j.S.room && !j.audio.paused && j.audio.currentTime > 0.4; }), { what: 'a song', timeout: 20000 }).then(() => true, () => false);
    check(song, 'and a song plays while they wait', `after ${seconds()} s`); await shot(p, 'waking');
  } else console.log('     the live server was awake, so there was nothing to see');
  await p.until(playing, 'music', 130000);
  check(await p.run(() => document.querySelector('#wakePill').hidden), 'one tap was enough: the room opens by itself', `${seconds()} s after opening the page`);
  await wait(1500); await shot(p, 'woken');
  check(!p.errors.length, 'no errors on the page', p.errors.join(' | ').slice(0, 300));
}
try {
  if (process.env.ONLY === 'wake') { await firstVisitor(); throw null; }
  if (process.env.ONLY === 'accounts') { if (check(!!people, 'the site has accounts')) await accounts(); throw null; }
  if (process.env.ONLY === 'friends') { await withFriends(); throw null; }
  if (process.env.ONLY === 'rest') {
    for (let i = 0; i < (Number(process.env.TIMES) || 1); i++) {
      await rest().catch(async e => { console.error(e); failed++; await lookAround(); });
      for (const p of pages.splice(0)) await p.quit().catch(() => {});
    }
    throw null;
  }
  // ---------- the servers ----------
  let ready = await json('/readyz');
  for (let i = 0; i < 12 && !ready.ok; i++) { await wait(10000); ready = await json('/readyz'); } // it may have been asleep
  check(ready.ok, 'the website reaches the live server', `${ready.live?.ms ?? '?'} ms${ready.live?.why ? `, ${ready.live.why}` : ''}`);
  const { host } = new URL(SITE);
  if (host.split('.').length === 2) {
    const www = await fetch(`https://www.${host}/r/ABCDEF`, { redirect: 'manual' }).catch(e => ({ status: e.message }));
    check(www.status === 308 && www.headers.get('location') === `https://${host}/r/ABCDEF`, 'www leads to the same place', www.status);
  }
  const src = await json('/api/sources');
  check(src.songs?.first?.ok && src.songs.first.loadsEarly, 'Audius songs answer and can load early', `${src.songs?.count} songs, ${src.songs?.first?.ms} ms`);
  check(src.bollywood?.first?.ok, 'Bollywood radio answers', `${src.bollywood?.count} stations`);
  const kinds = ['trending', 'desi', 'mood:chill', 'mood:focus', 'mood:party', 'mood:romance', 'genre:lofi', 'genre:electronic', 'genre:hiphop', 'radio:bollywood', 'radio:punjabi', 'radio:tamil', 'radio:india'];
  const full = [];
  for (let i = 0; i < kinds.length; i += 4) full.push(...await Promise.all(kinds.slice(i, i + 4).map(async s => [s, (await json(`/api/browse?shelf=${s}`).catch(() => ({}))).items?.length || 0]))); // a few at a time, as they load when you scroll
  check(full.every(([, n]) => n >= 6), 'every shelf has music', full.map(([s, n]) => `${s} ${n}`).join(', '));

  // ---------- somebody who has never been here ----------
  if (!people) {
    const nova = await chrome.person(SITE, { phone: true });
    const first = await nova.run(() => ({ says: document.querySelector('h1')?.textContent.trim(), scenes: document.querySelectorAll('.f-scene').length, app: !!window.__jam }));
    check(first.says === 'Same song, same second.' && first.scenes === 5 && !first.app, 'somebody new finds the homepage', first.says);
    await wait(1200); await shot(nova, 'homepage');
    await nova.type('#nameInput', 'Nova');
    await nova.tap('#startBtn');
    await nova.until(() => window.__jam?.S.roomCode, 'a room of their own', 130000);
    check(await nova.run(() => window.__jam.S.myName === 'Nova'), 'a name and Start: they’re in a room of their own', `${((Date.now() - nova.from) / 1000).toFixed(1)} s after opening the page`);
    // Which of the two pages somebody gets: the homepage is small and has no room in it. Some browsers want a tap on every page before it may sound, so there the app comes first (shared/door.js).
    const app = async (words, agent) => /id="roomView"/.test(await (await fetch(`${SITE}/${words}`, { headers: { 'user-agent': agent } })).text());
    const ANDROID = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36', IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
    for (const words of ['?source=app', '?app=90000', '?title=x&text=y']) check(await app(words, ANDROID), `${words} leads to the app`);
    check(!await app('', ANDROID) && await app('', IPHONE), 'an Android phone gets the homepage, an iPhone the app’s own first screen');
    await send(nova, 'room:leave', {}); await nova.quit();
  }

  // ---------- a first visit on a phone ----------
  const priya = await signedIn('Priya'), t0 = Date.now();
  const phone = await chrome.tab(SITE, { before: `localStorage.setItem('jam:name','Priya');${priya}` });
  await phone.until(() => window.__jam && document.querySelector('#nameInput').value === 'Priya' && !document.querySelector('#startBtn').disabled, 'the first screen', 30000);
  check(true, 'somebody this phone knows finds their name there, and can start', `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await wait(900); await shot(phone, 'home');
  const t4 = Date.now();
  await phone.run(() => window.__jam.go('search'));
  await phone.until(() => document.querySelectorAll('#searchStart .card .hit').length > 12, 'shelves', 30000);
  check(true, 'the page for finding songs fills with music', `${((Date.now() - t4) / 1000).toFixed(1)} s`);
  await wait(7000);
  const shelves = await phone.run(() => [...document.querySelectorAll('#searchStart .shelf')].map(s => `${s.querySelector('h2').textContent}: ${s.querySelectorAll('.card').length}`));
  console.log(`     ${shelves.join(' | ')}`);
  // Covers live on many small servers. How many come from the first one named, and how many after trying the spare ones?
  const arts = (await json('/api/browse?shelf=trending')).items.map(t => t.art).filter(Boolean);
  const covers = await phone.run(async list => {
    const load = url => new Promise(done => { const i = new Image(), end = v => { i.src = ''; done(v); }; i.onload = () => done(true); i.onerror = () => done(false); setTimeout(end, 6000, false); i.src = url; });
    const tries = await Promise.all(list.map(async art => { const [url, spare] = art.split('#'); let n = 1; for (const u of [url, ...(spare ? spare.split(',').map(h => url.replace(/^https:\/\/[^/]+/, `https://${h}`)) : [])]) { if (await load(u)) return n; n++; } return 0; }));
    return { all: list.length, first: tries.filter(n => n === 1).length, some: tries.filter(Boolean).length, spare: list.filter(a => a.includes('#')).length, seen: [...document.querySelectorAll('#searchStart .strip:not(.stations) .card')].slice(0, 3).filter(c => c.querySelector('img')?.naturalWidth > 0).length };
  }, arts);
  check(covers.some >= covers.all * 0.9 && covers.seen === 3, 'covers load', `${covers.some} of ${covers.all}, ${covers.first} of them from the first server; ${covers.spare} have spare ones`);
  await shot(phone, 'songs');

  const t1 = Date.now();
  await phone.tap('#searchStart .shelf .card .hit');
  await phone.until(playing, 'music', 130000);
  check(true, 'one tap on a song: a room, with real music', `${((Date.now() - t1) / 1000).toFixed(1)} s to first sound`);
  await wait(2500);
  await shot(phone, 'room');
  const code = await phone.run(() => window.__jam.S.roomCode);

  // ---------- a friend joins by link ----------
  const friend = await chrome.person(`${SITE}/?room=${code}`, { name: 'Rohan', face: '🧡' });
  await friend.tap('#joinGo');
  await friend.until(playing, 'the friend’s music', 30000);
  check(true, 'a friend joins by link and hears it', `${((Date.now() - friend.from) / 1000).toFixed(1)} s including opening the page`);
  await wait(6000);
  const apart = [];
  for (let i = 0; i < 5; i++) { const [a, b] = await Promise.all([phone.run(startedAt), friend.run(startedAt)]); apart.push(Math.abs(a - b)); await wait(700); }
  const middle = Math.round(apart.sort((a, b) => a - b)[2]);
  check(middle < 120, 'both hear the same moment', `${middle} ms apart`);
  await friend.tab('chat'); await friend.type('#chatInput', 'can you hear this too?'); await friend.key('Enter');
  await phone.until(() => /can you hear this too/.test(document.querySelector('#messages').textContent), 'the message', 8000);
  check(true, 'chat arrives');
  await wait(500);
  await shot(friend, 'laptop');
  const page = await (await fetch(`${SITE}/r/${code}`)).text();
  check(/Join “/.test(page) && /Playing now/.test(page), 'the invite link previews the room', (/<title>([^<]*)/.exec(page) || [])[1]);

  // ---------- search, and a YouTube video ----------
  await friend.run(() => window.__jam.go('search'));
  const t3 = Date.now();
  await friend.type('#searchInput', 'arijit');
  await friend.until(() => [...document.querySelectorAll('#searchResults li b')].filter(b => b.textContent.trim()).length > 5, 'search results', 20000);
  check(true, 'search finds real songs', `${((Date.now() - t3) / 1000).toFixed(1)} s`);
  await wait(1800);
  await shot(friend, 'search');
  await friend.run(() => window.__jam.go('room'));
  await send(phone, 'song:add', { url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE', mode: 'now' });
  const video = await until(() => friend.run(() => window.__jam.deck() === 'youtube' && document.querySelector('.yt iframe') !== null), { what: 'YouTube', timeout: 15000 }).then(() => true, () => false);
  await wait(6000);
  check(video, 'a pasted YouTube link opens YouTube’s own player');
  await shot(friend, 'youtube');
  const played = await until(() => friend.run(() => window.YT?.get?.('ytPlayer')?.getCurrentTime?.() > 1), { what: 'the video', timeout: 12000 }).then(() => true, () => false);
  if (played) check(true, 'and the video plays');
  else {
    // YouTube often refuses data-centre machines. An empty page with the same video tells whether it's the machine or the site.
    const page = `<!doctype html><title>plain</title><div id="p"></div><script src="https://www.youtube.com/iframe_api"></script><script>window.seen=[];function onYouTubeIframeAPIReady(){new YT.Player('p',{videoId:'M7lc1UVf-VE',playerVars:{autoplay:1,mute:1},events:{onStateChange:e=>seen.push('state '+e.data),onError:e=>seen.push('error '+e.data)}})}</script>`;
    const plain = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(page); }).listen(4300);
    const empty = await chrome.person('http://localhost:4300');
    await wait(12000);
    const seen = await empty.run(() => window.seen.join(', '));
    await shot(empty, 'youtube-plain');
    check(!/state 1(,|$)/.test(seen), 'YouTube doesn’t play for this machine even on an empty page, so this run can’t judge videos', `site: ${await friend.run(() => window.__jam.problem())}; empty page: ${seen || 'nothing'}`);
    await empty.quit(); plain.close();
  }
  await send(phone, 'song:add', { tracks: (await json('/api/browse?shelf=genre:lofi')).items.slice(0, 3).map(t => ({ src: t.src, ref: t.ref })), mode: 'now' });
  await phone.until(playing, 'songs again after the video', 30000);

  // ---------- the phone is locked ----------
  await phone.run(() => {
    const a = window.__jam.audio, w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 50)'])));
    let last = a.currentTime, at = performance.now(), quiet = 0;
    window.__gaps = [];
    window.__from = [];
    a.addEventListener('playing', () => window.__from.push({ src: a.src, at: Math.round(a.currentTime * 1000) }));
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
  await phone.run(() => { window.__gaps.length = 0; window.__from.length = 0; });
  await send(phone, 'player:seek', { position: length - 8 });
  await until(async () => { const x = await phone.run(look); return x.id !== before && x.playing && x.t > 2; }, { what: 'the next song', timeout: 30000 });
  await wait(1500);
  s = await phone.run(look);
  check(s.hidden && s.blob, `the next song starts by itself, still locked: ${s.song}`, `${s.gaps.length ? `${s.gaps.join(', ')} ms of silence` : 'no silence over 120 ms'}, drift ${s.drift} ms`);
  const first = await phone.run(() => ({ from: window.__from.find(f => f.src === window.__jam.audio.src)?.at, says: window.__jam.S.room.media.duration, is: window.__jam.audio.duration }));
  check(first.from < 60, 'from its first note', `${first.from} ms in`);
  check(Math.abs(first.says - first.is) < 0.1, 'the room knows its real length, so its ending isn’t cut off', `${first.is.toFixed(2)} s`);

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

  // ---------- pins and group picks, with real songs ----------
  const real = (await json('/api/browse?shelf=trending')).items.filter(t => t.duration > 100 && t.duration < 300);
  await send(phone, 'song:add', { tracks: real.slice(0, 3).map(ref), mode: 'now' });
  await phone.until(playing, 'songs again after the radio', 30000);
  await send(phone, 'player:seek', { position: 30 });
  await friend.run(() => window.__jam.go('room'));
  await wait(1500);
  await friend.react('🔥');
  await phone.until(() => document.querySelector('.pin'), 'the pin', 8000);
  check(true, 'a reaction stays on the line at its second');
  await send(phone, 'taste:add', { songs: real.slice(4, 8).map(ref) });
  await send(friend, 'taste:add', { songs: real.slice(6, 10).map(ref) });
  const { picks = [] } = await send(friend, 'taste:picks', { for: 'live' });
  check(picks[0]?.fans.length === 2, 'group picks start with songs both like', picks.slice(0, 3).map(p => `${p.title}: ${p.fans.join(' and ')}`).join(' | '));

  // ---------- loud mode: two real devices' sound clocks, real MP3s ----------
  const openLoud = p => p.more('Loud mode');
  await openLoud(phone);
  await phone.until(() => !document.querySelector('#loudView').hidden, 'loud mode', 10000);
  await friend.until(() => window.__jam.S.room.loud, 'the news'); await openLoud(friend);
  for (const p of [phone, friend]) await p.until(() => window.__jam.deck() === 'loud' && window.__jam.loudTime() > 1, 'the loud player', 40000);
  await wait(9000);
  const at = () => performance.timeOrigin + performance.now() - window.__jam.loudTime() * 1000, [x, y] = await Promise.all([phone.run(at), friend.run(at)]);
  check(Math.abs(x - y) < 15, 'loud mode plays a real song on two devices as one', `${Math.abs(x - y).toFixed(1)} ms apart by their sound cards’ clocks`);
  await shot(phone, 'loud');

  // ---------- a planned party ----------
  const live = await phone.run(() => document.querySelector('meta[name="jam-live-url"]').content), web = { extraHeaders: { origin: SITE } };
  const connect = async name => person(live || SITE, name, undefined, people ? { ...web, auth: { token: (await people.session(name)).access } } : web);
  const host_ = await connect('Meera'), guest = await connect('Kabir'), start = Date.now() + 14000;
  const made = await host_.create({ roomName: 'Test party', plan: { at: Date.now() + 3 * 86400000, tz: 'Asia/Kolkata' } });
  check(made.ok, 'a party can be planned', made.error);
  const { link } = host_.room.plan, invite = await (await fetch(`${SITE}/r/${made.state.code}?${link}`)).text();
  check(/<title>Test party: \w+day/.test(invite), 'its link says when it is', (/<title>([^<]*)/.exec(invite) || [])[1]);
  const ics = await fetch(`${SITE}/calendar?code=${made.state.code}&${link}`), text = await ics.text();
  check(/^text\/calendar/.test(ics.headers.get('content-type')) && text.includes('SUMMARY:Test party') && text.includes('TRIGGER:-PT10M'), 'and it goes into a calendar, with a reminder');
  const seen = await chrome.person(`${SITE}/?room=${made.state.code}&${link}`, { phone: true });
  await seen.until(() => document.querySelector('#joinGo').textContent === 'I’m coming', 'the party invite', 20000);
  await wait(900);
  await shot(seen, 'party');
  await seen.quit();
  await guest.ask('room:rsvp', { code: made.state.code, name: 'Kabir', clientId: guest.clientId, party: Object.fromEntries(new URLSearchParams(link)) });
  await host_.sees(r => r.plan.count === 2, 'the guest list');
  await host_.ask('song:add', { track: ref(real[1]) });
  await host_.ask('room:plan', { at: start, tz: 'Asia/Kolkata' });
  await host_.sees(r => r.media, 'the party starting by itself', 25000);
  check(host_.room.at === start && Date.now() < start + 300, 'and at its time the music starts by itself', `told ${start - Date.now()} ms ahead`);
  await host_.ask('room:end'); host_.close(); guest.close();

  await send(phone, 'room:end', {});
  if (people) await accounts();
  check(!phone.errors.length && !friend.errors.length, 'no errors on the pages', [...phone.errors, ...friend.errors].join(' | ').slice(0, 400));

  await rest();
} catch (e) { if (e) { console.error(e); failed++; await lookAround(); } } finally {
  await chrome.stop();
  const left = await people?.goodbye().catch(e => [e.message]);
  if (left) check(!left.length, 'everyone who was made for this test has deleted their account', left.join(', '));
}
console.log(failed ? `\n${failed} problem(s)` : '\nThe live site works');
process.exit(failed ? 1 : 0);

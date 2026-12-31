// The promise of OneMeet, tested: the music keeps playing when the phone is locked.
// Real Chrome, a tab that is really hidden, a real server, other people in the room.
//   xvfb-run -a node tests/browser/locked-phone.mjs          about 3 minutes
//   xvfb-run -a node tests/browser/locked-phone.mjs --long    adds 8 minutes in the background
import { readFileSync } from 'node:fs';
import { startChrome } from './chrome.mjs';
import { startFakeMusic, DURATIONS } from '../fake-music.mjs';
import { person, startServer, until, wait } from '../helpers.mjs';

let failed = 0;
const check = (ok, label, note = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${note !== '' ? ` (${note})` : ''}`); if (!ok) failed++; };
const PORT = 4210, MUSIC = 4211;
let music = await startFakeMusic(MUSIC);
const env = { JAM_FAKE_MUSIC: music.url };
let server = await startServer(PORT, env);
const chrome = await startChrome();
const song = i => ({ src: 'audius', ref: `fake${i}` });

/** What the phone is doing, measured inside the hidden tab. Silence is timed in a worker, which isn't throttled. */
const probe = () => {
  const a = window.__jam.audio;
  const w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 50)'])));
  let last = a.currentTime, at = performance.now(), quiet = 0;
  window.__gaps = [];
  w.onmessage = () => { const n = a.currentTime, t = performance.now(); if (a.paused || n === last) quiet += t - at; else { if (quiet > 120) window.__gaps.push(Math.round(quiet)); quiet = 0; } last = n; at = t; };
  window.__ticks = 0;
  setInterval(() => window.__ticks++, 100);
};
/** An ear on the sound: how long it was silent, and where in the file each song started. */
const listen = async () => {
  const a = window.__jam.audio, ctx = new AudioContext();
  const code = `registerProcessor('ear', class extends AudioWorkletProcessor {
    constructor() { super(); this.n = 0; }
    process([input]) {
      const loud = input[0]?.some(v => Math.abs(v) > 0.002);
      if (!loud) this.n++; else { if (this.n > 1) this.port.postMessage(Math.round(this.n * 128000 / sampleRate)); this.n = 0; }
      return true;
    }
  })`;
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  const sound = ctx.createMediaElementSource(a), node = new AudioWorkletNode(ctx, 'ear');
  sound.connect(node); sound.connect(ctx.destination);
  window.__quiet = []; window.__from = [];
  node.port.onmessage = ({ data }) => window.__quiet.push(data);
  a.addEventListener('playing', () => window.__from.push(Math.round(a.currentTime * 1000)));
};
const look = () => { const j = window.__jam, i = j.plan()?.item; return { hidden: document.hidden, song: i?.title, ref: i?.ref, t: j.audio.currentTime, playing: !j.audio.paused, src: j.audio.src.slice(0, 5), drift: j.syncInfo().drift, hush: j.syncInfo().hush, lock: navigator.mediaSession.metadata?.title, state: navigator.mediaSession.playbackState, gaps: window.__gaps }; };

/** Watching a video, then a look into another app, and back. (--away runs only this) */
async function awayAndBack() {
  const host = person(`http://localhost:${PORT}`, 'Bilal', 'host-9'), { state } = await host.ask('room:create', { name: 'Bilal', clientId: 'host-9', roomName: 'Videos', packed: 1 });
  const phone = await chrome.tab(`http://localhost:${PORT}/?room=${state.code}`, { before: `localStorage.setItem('jam:name','Priya');\n${readFileSync(new URL('./fake-youtube.js', import.meta.url), 'utf8')}` });
  await phone.tap('#joinGo'); await phone.until(() => window.__jam.S.roomCode, 'the room');
  const other = await chrome.tab('about:blank'); await phone.show();
  await host.ask('song:add', { track: { src: 'youtube', ref: 'FAKEVIDEO02' }, mode: 'now' });
  await phone.until(() => window.__yt?.getPlayerState() === 1 && window.__yt.getCurrentTime() > 2, 'the video', 15000);
  const left = Date.now();
  await other.show();
  await until(async () => (await phone.run(() => document.hidden && !window.__jam.audio.paused && !window.__jam.syncInfo().hush && window.__jam.audio.currentTime > 0.2)), { what: 'other music', timeout: 8000 });
  check(await phone.run(() => window.__yt.getPlayerState() !== 1), 'switching to another app during a video: the video stops, and other music starts', `${((Date.now() - left) / 1000).toFixed(1)} s`);
  await wait(6000); // (YouTube gives up trying after 4 seconds: that must not stop the other music)
  check(await phone.run(() => !!window.__jam.syncInfo().away && !/^Video/.test(navigator.mediaSession.metadata.title) && !window.__jam.audio.paused), 'it goes on, and the lock screen names the song');
  await phone.show();
  await phone.until(() => !document.hidden && window.__jam.deck() === 'youtube' && window.__yt.getPlayerState() === 1 && window.__jam.audio.paused, 'the video again', 10000);
  await wait(2500);
  const s = await phone.run(() => { const j = window.__jam; return { at: window.__yt.getCurrentTime(), room: j.position?.() ?? null, drift: j.syncInfo().drift }; });
  check(Math.abs(s.drift) < 900, 'back again: the other music stops, and the video goes on where the room is', `at ${s.at.toFixed(1)} s, ${s.drift} ms from the room`);
  check(!phone.errors.length, 'and no errors on that page', phone.errors.join(' | ').slice(0, 300));
  host.close(); phone.close(); other.close();
}

try {
  await awayAndBack();
  if (process.argv.includes('--away')) { await chrome.stop(); process.exit(failed ? 1 : 0); }
  // The host is on another device; the phone joins from an invite and taps once.
  const host = person(`http://localhost:${PORT}`, 'Asha', 'host-1');
  const { state } = await host.create();
  await host.ask('room:settings', { autoplay: false });
  await host.ask('song:add', { tracks: [song(3), song(5), song(1), song(0), song(6)], mode: 'now' });
  const phone = await chrome.tab(`http://localhost:${PORT}/?room=${state.code}`, { before: `localStorage.setItem('jam:name','Priya');\n${readFileSync(new URL('./fake-youtube.js', import.meta.url), 'utf8')}` });
  await phone.tap('#joinGo');
  await phone.until(() => window.__jam.S.roomCode && !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.5, 'music after one tap');
  check(true, 'one tap on “Join and listen” starts the music');
  await phone.run(probe);

  // ---------- lock the phone ----------
  const other = await chrome.tab('about:blank');
  await other.show();
  let s = await phone.run(look);
  check(s.hidden, 'the tab is really hidden');
  const t0 = await phone.run(() => window.__ticks);
  await wait(5000);
  const ticks = (await phone.run(() => window.__ticks)) - t0;
  check(ticks < 15, 'Chrome is throttling this tab like a phone would', `${ticks} timer ticks in 5 s instead of 50`);
  check((await phone.run(look)).playing, 'the music plays on');
  check((await host.sees(r => r.users.find(u => u.name === 'Priya')?.status === 'pocket', 'pocket status')) !== null, 'friends see “phone locked, still listening”');

  // ---------- songs change by themselves ----------
  for (const ref of ['fake5', 'fake1']) {
    await until(async () => { const x = await phone.run(look); return x.ref === ref && x.playing && x.t > 1; }, { what: ref, timeout: 32000 });
    s = await phone.run(look);
    check(s.hidden && s.lock === s.song, `the next song starts in the background: ${s.song}`, `drift ${s.drift} ms, lock screen shows “${s.lock}”`);
  }
  s = await phone.run(look);
  check(s.src === 'blob:', 'songs were already on the phone before they started');
  check(s.gaps.every(g => g < 400), 'no long pause between songs', s.gaps.length ? `by the player’s own coarse clock ${s.gaps.join(', ')} ms; measured properly below` : 'nothing over 120 ms');

  // ---------- the host pauses, then plays again ----------
  await host.ask('player:pause');
  await until(async () => (await phone.run(look)).hush, { what: 'quiet waiting', timeout: 5000 });
  check((await phone.run(look)).state === 'paused', 'when the host pauses, the locked phone goes quiet and stays reachable');
  await wait(6000);
  await host.ask('player:play');
  await until(async () => { const x = await phone.run(look); return !x.hush && x.playing && x.ref === 'fake1'; }, { what: 'resuming', timeout: 5000 });
  check(true, 'when the host plays again, the locked phone joins in by itself');

  // ---------- lock-screen buttons ----------
  await until(async () => Math.abs((await phone.run(look)).drift) < 100, { what: 'sync', timeout: 6000 });
  await phone.run(() => window.__jam.press.pause());
  await until(async () => !(await phone.run(look)).playing, { what: 'pause' });
  check(host.room.playing && host.room.users.find(u => u.name === 'Priya').status !== 'listening', 'a guest’s lock-screen pause stops only their phone');
  await wait(1500);
  await phone.run(() => window.__jam.press.play());
  await until(async () => { const x = await phone.run(look); return x.playing && Math.abs(x.drift) < 150; }, { what: 'live again', timeout: 6000 });
  check(true, 'lock-screen play joins back in at the live position');

  // ---------- a YouTube video in the middle ----------
  await host.ask('song:add', { track: { src: 'youtube', ref: 'FAKEVIDEO00' }, mode: 'now' });
  const heard = () => phone.run(() => { const a = window.__jam.audio, m = navigator.mediaSession.metadata; return { on: !a.paused && !window.__jam.syncInfo().hush && a.currentTime > 0.3, title: m?.title, artist: m?.artist, src: a.src, t: a.currentTime }; });
  await until(async () => { const x = await heard(); return x.on && /^Until you’re back|Until you’re back: the room is watching Kesariya/.test(x.artist); }, { what: 'other music', timeout: 9000 });
  const first = await heard();
  check((await phone.run(look)).hidden, 'a YouTube video never plays on a locked phone: other music takes over on this phone', `“${first.title}”`);
  await phone.run(() => window.__jam.press.next());
  const second = await until(async () => { const x = await heard(); return x.on && x.title !== first.title && x; }, { what: 'another song', timeout: 6000 });
  check(host.room.media.ref === 'FAKEVIDEO00' && host.room.playing, 'its “next” changes only this phone; the others go on watching', `“${second.title}”`);
  await phone.run(() => { window.__jam.audio.currentTime = window.__jam.audio.duration - 0.8; });
  await until(async () => { const x = await heard(); return x.on && x.title !== second.title; }, { what: 'a third song', timeout: 8000 });
  check(true, 'when that one ends, the next one follows by itself');
  await phone.run(() => localStorage.setItem('jam:away', '0'));
  await until(async () => (await phone.run(look)).hush, { what: 'quiet', timeout: 6000 });
  check(/^Video in the room/.test((await phone.run(look)).lock), 'switched off in the settings, the phone stays quiet and says what’s on');
  await phone.run(() => localStorage.removeItem('jam:away'));
  await host.ask('media:next');
  await until(async () => { const x = await phone.run(look); return x.playing && !x.hush && x.ref === 'fake0' && Math.abs(x.drift) < 150; }, { what: 'song after the video', timeout: 8000 });
  check(true, 'and the room’s own music takes over again, in step, with the next song');

  // ---------- no signal at all ----------
  await until(() => phone.run(() => window.__jam.syncInfo().ready), { what: 'the next song to load early', timeout: 20000 });
  await host.ask('player:seek', { position: DURATIONS[0] - 5 });
  await until(async () => (await phone.run(look)).t > DURATIONS[0] - 5.5, { what: 'the seek' });
  await phone.run(() => { window.__gaps.length = 0; });
  server.child.kill('SIGKILL');
  music.close();
  await until(async () => { const x = await phone.run(look); return x.ref === 'fake6' && x.playing && x.t > 2; }, { what: 'the next song without a connection', timeout: 12000 });
  s = await phone.run(look);
  check(s.hidden && s.playing, `server and internet gone: the phone still moves on to ${s.song}`, s.gaps.length ? `silence ${s.gaps.join(', ')} ms` : 'no silence');
  music = await startFakeMusic(MUSIC);
  server = await startServer(PORT, env);
  await phone.until(() => window.__jam.S.myId && document.body.classList.contains('offline') === false && window.__jam.connected(), 'reconnecting', 20000);
  s = await phone.run(look);
  check(s.playing && s.ref === 'fake6', 'back online: same room, same song, never stopped', `drift ${s.drift} ms`);

  // ---------- a long time in the pocket ----------
  if (process.argv.includes('--long')) {
    await phone.run(() => { window.__gaps.length = 0; });
    const back = person(`http://localhost:${PORT}`, 'Asha', 'host-1');
    await back.join(state.code, { restore: { pass: host.pass } });
    await back.ask('room:settings', { repeat: 'all' });
    await back.ask('song:add', { tracks: [song(2), song(4), song(7), song(8), song(9)], mode: 'now' });
    const began = Date.now(), seen = new Set();
    while (Date.now() - began < 8 * 60000) {
      await wait(4000);
      const x = await phone.run(look);
      seen.add(x.ref);
      if (!x.hidden || !x.playing || x.hush) { await wait(1500); const y = await phone.run(look); if (!y.playing || y.hush) { check(false, 'stopped in the background', JSON.stringify(y)); break; } }
    }
    s = await phone.run(look);
    check(s.playing && seen.size >= 5, 'still playing after 8 more minutes in the background', `${seen.size} different songs, drift ${s.drift} ms, silences ${s.gaps.length ? s.gaps.join(', ') : 'none'}`);
    back.close();
  }

  // ---------- somebody asks something meanwhile, then unlock ----------
  const friend = person(`http://localhost:${PORT}`, 'Kabir', 'host-2'), yes = new Promise(r => friend.socket.once('friend:accepted', r));
  await friend.join(state.code);
  await friend.ask('friend:offer', { id: friend.room.users.find(u => u.name === 'Priya').id, key: 'ab'.repeat(16) });
  await phone.until(() => !!document.querySelector('.knock'), 'the question');
  await wait(2000);
  // From the moment it's unlocked: when the key on the question is there for a finger, and how far it moved until then.
  await phone.run(() => { window.__first = new Promise(done => document.addEventListener('visibilitychange', () => { const b = document.querySelector('.knock .primary'), from = performance.now(), y = []; const each = () => { y.push(b.getBoundingClientRect().y); if (getComputedStyle(b).pointerEvents === 'none') return requestAnimationFrame(each); done({ after: Math.round(performance.now() - from), moved: Math.round(y[0] - y.at(-1)), still: Math.abs(y.at(-1) - (y.at(-2) ?? 0)) < 1 }); }; each(); }, { once: true })); });
  await phone.show();
  await phone.until(() => !document.hidden, 'the phone being unlocked');
  await wait(1500);
  s = await phone.run(look);
  check(s.playing && Math.abs(s.drift) < 150, 'unlocking: still playing, in step', `drift ${s.drift} ms`);
  const came = await phone.run(() => window.__first);
  check(came.still && came.moved > 10 && came.after > 250, 'a friend’s question from meanwhile slides in now, and can’t be answered by accident before it stands still', `${came.after} ms`);
  await phone.tap('.knock .primary');
  check((await Promise.race([yes, wait(5000)]))?.name === 'Priya', 'then one tap on Yes counts');
  check(!phone.errors.length, 'no errors on the page', phone.errors.join(' | ').slice(0, 300));
  host.close(); friend.close();

  // ---------- a planned party, with the phone locked ----------
  const planner = person(`http://localhost:${PORT}`, 'Zoya', 'host-3');
  const { state: eve } = await planner.create({ roomName: 'Diwali night', plan: { at: Date.now() + 40 * 60000 } });
  await planner.ask('song:add', { tracks: [song(4), song(9)] });
  const guest = await chrome.tab(`http://localhost:${PORT}/?room=${eve.code}`, { before: "localStorage.setItem('jam:name','Kabir')" });
  await guest.tap('#joinIn');
  await guest.until(() => window.__jam.S.room?.plan && window.__jam.S.roomCode, 'the waiting room');
  await guest.run(probe);
  await other.show();
  await until(async () => (await guest.run(look)).hush, { what: 'staying awake for the party', timeout: 5000 });
  check(/^Starts at /.test(await guest.run(() => navigator.mediaSession.metadata?.artist)), 'before a party a locked phone stays awake, and its lock screen says when it starts', await guest.run(() => navigator.mediaSession.metadata.artist));
  const startAt = Date.now() + 9000;
  await planner.ask('room:plan', { at: startAt });
  await until(() => guest.run(t => window.__jam.S.room.plan.at === t, startAt), { what: 'the new time' });
  await wait(5500); // two seconds before the start, the server goes down
  server.child.kill('SIGKILL');
  await until(async () => { const x = await guest.run(look); return x.playing && !x.hush && x.ref === 'fake4' && x.t > 1.5; }, { what: 'the party starting by itself', timeout: 9000 });
  const began = await guest.run(() => performance.timeOrigin + performance.now() - window.__jam.audio.currentTime * 1000);
  check((await guest.run(look)).hidden && Math.abs(began - startAt) < 150, 'phone locked, server gone: the party still starts on the second', `${Math.round(began - startAt)} ms from the planned time`);
  server = await startServer(PORT, env);
  planner.close();
  await guest.send('Page.navigate', { url: 'about:blank' });

  // ---------- loud mode, and then someone locks the phone ----------
  const big = person(`http://localhost:${PORT}`, 'Isha', 'host-4');
  const { state: speaker } = await big.create();
  await big.ask('room:settings', { repeat: 'one' });
  await big.ask('song:add', { track: song(4), mode: 'now' });
  await big.ask('loud:join');
  const part = await chrome.tab(`http://localhost:${PORT}/?room=${speaker.code}&loud=1`, { before: "localStorage.setItem('jam:name','Dev')" });
  await part.tap('#joinGo');
  await part.until(() => window.__jam.deck() === 'loud' && window.__jam.loudTime() > 0.3, 'the loud player', 15000);
  await part.run(probe);
  await other.show();
  await until(async () => { const x = await part.run(look); return x.hidden && x.playing && !x.hush && x.ref === 'fake4' && Math.abs(x.drift) < 150; }, { what: 'the ordinary player taking over', timeout: 8000 });
  check(true, 'locking a phone that’s part of the big speaker: it goes on playing in the background');
  await part.show();
  await part.until(() => window.__jam.deck() === 'loud' && Math.abs(window.__jam.syncInfo().drift) < 5, 'the loud player again', 8000);
  check(true, 'unlocked, it’s part of the big speaker again');
  await part.send('Page.navigate', { url: 'about:blank' });
  big.close();

  // ---------- a radio show, heard on a locked phone ----------
  const talker = await chrome.person(`http://localhost:${PORT}`, { name: 'Nila' });
  await talker.tap('#startBtn');
  await talker.until(() => window.__jam.S.roomCode, 'a room');
  await talker.run(t => window.__jam.socket.emitWithAck('room:settings', { repeat: 'one' }).then(() => window.__jam.socket.emitWithAck('song:add', { track: t, mode: 'now' })).then(() => {}), song(4));
  const ride = await chrome.tab(`http://localhost:${PORT}/?room=${await talker.run(() => window.__jam.S.roomCode)}`, { before: "localStorage.setItem('jam:name','Omar')" });
  await ride.tap('#joinGo');
  await ride.until(() => window.__jam.S.roomCode && !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.5, 'music after one tap');
  await other.show();
  await ride.until(() => document.hidden, 'the phone being locked');
  await talker.more('Go on air');
  await talker.tap('dialog.confirm .primary');
  await ride.until(() => [...document.querySelectorAll('audio[data-speaker]')].some(a => !a.paused && a.currentTime > 0.3), 'the voice', 15000);
  await ride.until(() => window.__jam.audio.volume < 0.35, 'the music dipping', 5000);
  check(await ride.run(() => document.hidden && !window.__jam.audio.paused), 'a radio show that starts after the phone was locked is heard, and the music dips under the voice');
  await talker.tap('#airMute');
  const hushed = Date.now();
  await ride.until(() => window.__jam.audio.volume > 0.95, 'the music coming back', 6000);
  check(Date.now() - hushed < 4000, 'and comes back soon after they stop', `${((Date.now() - hushed) / 1000).toFixed(1)} s`);
  await ride.send('Page.navigate', { url: 'about:blank' });
  await talker.quit();

  // ---------- between songs, measured in the sound itself ----------
  // Another locked phone, with an ear on its sound: it counts silent samples in the audio thread.
  const dj = person(`http://localhost:${PORT}`, 'Ravi', 'host-2');
  const { state: party } = await dj.create();
  await dj.ask('room:settings', { autoplay: false, repeat: 'all' });
  await dj.ask('song:add', { tracks: [song(3), song(5), song(1), song(0), song(6), song(2)], mode: 'now' });
  const ear = await chrome.tab('about:blank');
  await ear.send('Page.setBypassCSP', { enabled: true }); // only so this test may add its measuring script
  await ear.send('Page.addScriptToEvaluateOnNewDocument', { source: "try { localStorage.setItem('jam:name', 'Meera') } catch {}" });
  await ear.send('Page.navigate', { url: `http://localhost:${PORT}/?room=${party.code}` });
  await ear.until(() => !!document.querySelector('#joinDialog')?.open, 'the invite');
  await ear.run(() => { window.__jam.audio.crossOrigin = 'anonymous'; }); // lets the ear hear the first song too, which comes straight from its address
  await ear.tap('#joinGo');
  await ear.until(() => window.__jam.S.roomCode && !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.5, 'music after one tap');
  await ear.run(listen);
  await other.show();
  const quiet = [], from = [];
  for (let i = 0; i < 6; i++) {
    await until(() => ear.run(() => window.__jam.syncInfo().ready), { what: 'the next song to load early', timeout: 20000 });
    const { id, duration } = await ear.run(() => { const m = window.__jam.plan().item; return { id: m.id, duration: m.duration }; });
    await dj.ask('player:seek', { position: duration - 3.5 });
    await wait(2500);
    await ear.run(() => { window.__quiet = []; window.__from = []; });
    await until(() => ear.run(was => { const t = window.__jam.audio.currentTime; return window.__jam.plan().item.id !== was && t > 0.6 && t < 6; }, id), { what: 'the next song', timeout: 9000 });
    await wait(300);
    const x = await ear.run(() => ({ quiet: window.__quiet, from: window.__from[0] }));
    quiet.push(x.quiet.reduce((a, b) => a + b, 0)); from.push(x.from);
  }
  const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
  check(middle(quiet) < 120 && Math.max(...quiet) < 300, 'the silence between two songs is a blink', `${quiet.join(', ')} ms`);
  check(middle(from) < 30, 'every song starts from its first note', `${from.join(', ')} ms in`);
  dj.close();
} catch (e) { console.error(e); failed++; } finally {
  await chrome.stop();
  await server.stop().catch(() => {});
  music.close();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll locked-phone checks passed');
process.exit(failed ? 1 : 0);

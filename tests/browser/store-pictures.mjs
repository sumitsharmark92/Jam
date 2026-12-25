// Takes the two pictures the "Install app" window shows (public/screens/), from the real app.
//   JAM_COVERS=<folder with 0.webp to 11.webp> node tests/browser/store-pictures.mjs
// Run it after a visible design change. The songs and people in them are made up.
import { mkdirSync, writeFileSync } from 'node:fs';
import { startChrome } from './chrome.mjs';
import { startFakeMusic } from '../fake-music.mjs';
import { person, startServer, wait } from '../helpers.mjs';

mkdirSync('public/screens', { recursive: true });
const music = await startFakeMusic(4251);
const server = await startServer(4250, { JAM_FAKE_MUSIC: music.url });
const chrome = await startChrome({ port: 9378, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const BASE = 'http://localhost:4250';

const host = person(BASE, 'Asha');
const { state } = await host.create({ face: '💗', roomName: 'Rooftop Sundays' });
const guests = [];
for (const [n, f] of [['Kabir', '🧡'], ['Meera', '💜'], ['Ishaan', '💚'], ['Zoya', '🩵'], ['Nila', '💙']]) { const g = person(BASE, n); await g.join(state.code, { face: f }); guests.push(g); }
const song = i => ({ src: 'audius', ref: `fake${i}` });
await host.ask('room:settings', { repeat: 'one' });
await host.ask('song:add', { track: song(4), mode: 'now' });
for (const [g, i] of [[0, 2], [1, 7], [2, 0], [0, 10], [3, 1]]) await guests[g].ask('song:add', { track: song(i) });
guests[0].socket.emit('presence:status', { status: 'pocket' });
for (const [g, e] of [[0, '🔥'], [1, '🔥'], [2, '❤️'], [3, '💃']]) guests[g].socket.emit('react', { emoji: e });
for (const [g, t] of [[0, 'this song!! 🔥'], [1, 'whoever added Monsoon Math has excellent taste'], [2, 'queue the slow one next pls'], [0, 'on the metro, phone in my pocket and it’s still going 😭'], [3, '🔥🔥🔥'], [1, '@Asha can we do a round of Guess the Song after this?']]) await guests[g].ask('chat:send', { text: t });

for (const [file, options] of [['room', { phone: true, width: 390, height: 844, scale: 2 }], ['laptop', { width: 1440, height: 900 }]]) {
  const p = await chrome.person(BASE, { name: 'Sumit', face: '🤍', before: "localStorage.setItem('jam:gl', 'on'); localStorage.setItem('jam:swipehint', '1')", ...options });
  await p.open(`${BASE}/?room=${state.code}`); await wait(600);
  await p.tap('#joinGo');
  await p.until(() => window.__jam.S.roomCode && window.__jam.audio.currentTime > 0.4, 'music', 15000);
  await p.until(() => { const s = window.__jam.position(); return s > 11 && s < 14; }, 'the middle of the song', 40000);
  await p.until(() => document.querySelector('#syncText').textContent === 'In sync', 'being in sync', 20000);
  await p.until(() => !document.querySelector('.doors.opening'), 'the doors to be open', 20000); await wait(2500);
  writeFileSync(`public/screens/${file}.jpg`, Buffer.from(await p.picture({ format: 'jpeg', quality: 82 }), 'base64'));
  await p.quit();
}
await chrome.stop(); await server.stop(); music.close();
console.log('Saved public/screens/room.jpg and public/screens/laptop.jpg');
process.exit(0);

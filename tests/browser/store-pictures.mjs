// Takes the two pictures the "Install app" window shows (public/screens/), from the real app, and makes the two that show up where
// somebody shares a link: to a room (public/og.jpg, where one place is still free) and to the site (public/welcome.jpg). Both are
// the first screen itself, standing still at its strongest moment.
//   JAM_COVERS=<folder with 0.webp to 11.webp> node tests/browser/store-pictures.mjs [screens|links]    (only those two)
// Run it after a visible design change. The songs and people in them are made up.
import { mkdirSync, writeFileSync } from 'node:fs';
import { startChrome } from './chrome.mjs';
import { startFakeMusic } from '../fake-music.mjs';
import { person, startServer, wait } from '../helpers.mjs';

mkdirSync('public/screens', { recursive: true });
const only = process.argv[2] || '', saved = [];
const save = async (p, file, quality) => { writeFileSync(`public/${file}`, Buffer.from(await p.picture({ format: 'jpeg', quality }), 'base64')); saved.push(`public/${file}`); };
const music = await startFakeMusic(4251);
const server = await startServer(4250, { JAM_FAKE_MUSIC: music.url });
const chrome = await startChrome({ port: 9378, headless: true });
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

for (const [file, options] of only === 'links' ? [] : [['room', { phone: true, width: 390, height: 844, scale: 2 }], ['laptop', { width: 1440, height: 900 }]]) {
  const p = await chrome.person(`${BASE}/jam`, { name: 'Sumit', face: '🤍', before: "localStorage.setItem('jam:swipehint', '1')", ...options });
  await p.open(`${BASE}/?room=${state.code}`); await wait(600);
  await p.tap('#joinGo');
  await p.until(() => window.__jam.S.roomCode && window.__jam.audio.currentTime > 0.4, 'music', 15000);
  await p.until(() => { const s = window.__jam.position(); return s > 11 && s < 14; }, 'the middle of the song', 40000);
  await p.until(() => { const s = window.__jam.syncInfo(); return s.ready && !s.waiting && Math.abs(s.drift) < 60; }, 'being in step', 20000);
  await wait(1500);
  await save(p, `screens/${file}.jpg`, 82);
  await p.quit();
}
for (const file of only === 'screens' ? [] : ['og', 'welcome']) {
  // Everybody's light is on. A form nobody can fill in stays out of a picture.
  const p = await chrome.person('about:blank', { width: 1200, height: 630 });
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await p.open(`${BASE}/welcome`);
  if (file === 'welcome') await p.type('#nameInput', 'Asha');
  await p.run(free => {
    document.activeElement.blur();
    if (free) document.querySelector('.f-under').textContent = 'One place is free. Come in with any name.';
    const css = new CSSStyleSheet(); // (the page allows no written-in styles)
    css.replaceSync(`
      .f-dock, .f-me, .f-corner, .f-clockline { display: none !important; } .front { --side: 58px !important; --lamp: 92px !important; } .f-scenes { scrollbar-width: none; }
      .f-column h1 { font-size: 106px !important; } .f-under { font-size: 26px !important; margin-top: 34px !important; }
      .f-wordmark { top: 38px !important; font-size: 23px !important; gap: 12px !important; } .f-wordmark svg { width: 30px !important; height: 30px !important; }
      .f-you b { opacity: ${free ? 1 : 0} !important; font-size: 17px !important; } .f-room .f-you:not(.on) .f-tube { box-shadow: inset 0 0 0 2px rgb(243 231 207 / .75) !important; }`);
    document.adoptedStyleSheets = [css];
  }, file === 'og');
  await wait(900);
  await save(p, `${file}.jpg`, 88);
  await p.quit();
}
await chrome.stop(); await server.stop(); music.close();
console.log(`Saved ${saved.join(', ')}`);
process.exit(0);

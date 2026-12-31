// Takes the two pictures the "Install app" window shows (public/screens/), from the real app, and makes the two that show up where
// somebody shares a link: to a room (public/og.jpg, drawn with the app's own bars) and to the site (public/welcome.jpg, the homepage).
//   JAM_COVERS=<folder with 0.webp to 11.webp> node tests/browser/store-pictures.mjs [og|welcome]    (only that one)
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

for (const [file, options] of only ? [] : [['room', { phone: true, width: 390, height: 844, scale: 2 }], ['laptop', { width: 1440, height: 900 }]]) {
  const p = await chrome.person(`${BASE}/jam`, { name: 'Sumit', face: '🤍', before: "localStorage.setItem('jam:swipehint', '1')", ...options });
  await p.open(`${BASE}/?room=${state.code}`); await wait(600);
  await p.tap('#joinGo');
  await p.until(() => window.__jam.S.roomCode && window.__jam.audio.currentTime > 0.4, 'music', 15000);
  await p.until(() => { const s = window.__jam.position(); return s > 11 && s < 14; }, 'the middle of the song', 40000);
  await p.until(() => document.querySelector('#syncText').textContent === 'In sync', 'being in sync', 20000);
  await wait(2500);
  await save(p, `screens/${file}.jpg`, 82);
  await p.quit();
}
if (!only || only === 'og') {
  const p = await chrome.person(`${BASE}/jam`, { name: 'Sumit', width: 1200, height: 630 });
  await p.run(() => {
    // Five friends make the M of the sign: their colours, how high they stand, and their names.
    const bars = [[1, 1, 'Priya'], [5, 0.73, 'Dev'], [7, 0.55, 'You'], [8, 0.71, 'Zoya'], [2, 0.98, 'Kabir']], lights = { 1: '#ff2fb0', 2: '#3ddc5b', 5: '#9b5cff', 7: '#fff1dc', 8: '#35c8ff' }, w = 104, full = 470;
    document.body.innerHTML = `<div id="og"><div class="say"><div class="home-mark"><img class="logo" src="/icons/mark.webp" alt=""><img class="word" src="/icons/word.svg" alt=""></div><h1>Meet in the same song</h1><p>Every phone plays it at the same second. No sign-up.</p></div>
      <div class="row-of">${bars.map(([n, high, name], i) => `<span class="seat" style="--x:${i * (w + 14)};--w:${w};--high:${Math.round(high * full)};--full:${full};--f:${Math.round(w * 0.5833)};--fc:${lights[n]};--p:url(/stage/bar-${n}.webp)"><i class="spill"></i><i class="halo"></i><span class="light"><span class="tube"><span class="lift"><span class="dance"><i></i><b>${name}</b></span></span></span><i class="foot"></i></span></span>`).join('')}</div></div>`;
    const css = new CSSStyleSheet(); // the page's own rules allow no written-in styles
    css.replaceSync(`
      #og { position: fixed; inset: 0; z-index: 9; background: radial-gradient(520px 560px at 940px 640px, rgb(96 74 255 / .5), transparent), radial-gradient(420px 460px at 640px 660px, rgb(255 47 176 / .34), transparent), radial-gradient(420px 460px at 1200px 640px, rgb(61 220 91 / .22), transparent), #070710; color: #fff; }
      #og .say { position: absolute; left: 64px; top: 78px; width: 490px; } #og .home-mark { display: flex; align-items: center; gap: 14px; justify-content: flex-start; margin: 0; } #og .logo { width: 104px; height: 104px; } #og .word { width: auto; height: 44px; }
      #og h1 { margin: 44px 0 0; font-size: 84px; line-height: .98; letter-spacing: -.035em; font-weight: 800; font-stretch: 100%; } #og p { margin: 28px 0 0; font-size: 28px; line-height: 1.3; color: #d9d9ea; }
      #og .row-of { inset: auto; left: 574px; bottom: 62px; width: 580px; height: 480px; }`);
    document.adoptedStyleSheets = [css];
  });
  await wait(1500);
  await save(p, 'og.jpg', 86);
  await p.quit();
}
if (!only || only === 'welcome') {
  // The room at its strongest moment, with everybody's light on. A form nobody can fill in stays out of it.
  const p = await chrome.person('about:blank', { width: 1200, height: 630 });
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await p.open(`${BASE}/welcome`); await p.type('.room [data-is=name]', 'Asha');
  await p.run(() => {
    document.activeElement.blur();
    const css = new CSSStyleSheet();
    css.replaceSync(`
      .dock, .corner, .clockline, .who b { display: none !important; } :root { --edge: 58px !important; --lamp: 91px !important; } #scenes { scrollbar-width: none; }
      h1 { font-size: 109px !important; } .under { font-size: 25px; margin-top: 36px !important; } .column { translate: 0 -46% !important; }
      .wordmark { top: 38px !important; font-size: 23px; gap: 12px; } .wordmark svg { width: 30px; height: 30px; }`);
    document.adoptedStyleSheets = [css];
  });
  await wait(900);
  await save(p, 'welcome.jpg', 88);
  await p.quit();
}
await chrome.stop(); await server.stop(); music.close();
console.log(`Saved ${saved.join(', ')}`);
process.exit(0);

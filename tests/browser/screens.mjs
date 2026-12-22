// Every main screen at nine sizes: nothing may spill sideways, nothing important may be cut off, touch
// targets must be big enough, and axe (an accessibility checker) must find nothing to fix.
//   node tests/browser/screens.mjs [folder for pictures]      (WIDTHS=320,1024 checks only those)
import { mkdirSync, readFileSync } from 'node:fs';
import { startChrome } from './chrome.mjs';
import { startFakeMusic } from '../fake-music.mjs';
import { person, startServer, wait } from '../helpers.mjs';

const out = process.argv[2] || '';
if (out) mkdirSync(out, { recursive: true });
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const music = await startFakeMusic(4241);
const server = await startServer(4240, { JAM_FAKE_MUSIC: music.url });
const chrome = await startChrome({ port: 9377, headless: true });
const BASE = 'http://localhost:4240';
let failed = 0, passed = 0;
const problems = [];
const check = (ok, label, note) => { if (ok) passed++; else { failed++; problems.push(`${label}: ${note}`); console.log(`  FAIL ${label}: ${note}`); } };

// A lively room for the pictures and layouts: long names, votes, chat, someone stopped, someone in their pocket.
const host = person(BASE, 'Asha');
const { state } = await host.create({ face: '🦊', roomName: 'Rooftop Sundays with everyone' });
const guests = [];
for (const [n, f] of [['Kabir', '🐼'], ['Meera Krishnamurthy', '🦉'], ['Dev', ''], ['Zoya', '🎧'], ['Ishaan', '🥭'], ['Nila', '🐳']]) { const g = person(BASE, n); await g.join(state.code, { face: f }); guests.push(g); }
const song = i => ({ src: 'audius', ref: `fake${i}` });
await host.ask('room:settings', { repeat: 'one', approval: false });
await host.ask('song:add', { track: song(4), mode: 'now' });
for (const [g, i] of [[0, 2], [1, 7], [2, 0], [0, 10]]) await guests[g].ask('song:add', { track: song(i) });
await guests[3].ask('song:add', { track: { src: 'youtube', ref: 'FAKEVIDEO00' } });
await guests[1].ask('queue:vote', { id: host.room.queue[0].id });
guests[0].socket.emit('presence:status', { status: 'pocket' });
guests[4].socket.emit('presence:status', { status: 'stopped', position: 4 });
for (const [g, t] of [[0, 'this song!! 🔥'], [1, 'whoever added Monsoon Math has excellent taste'], [2, 'queue the slow one next pls'], [0, 'on the metro, phone in my pocket and it’s still going 😭'], [3, '🔥🔥🔥'], [1, '@Asha can we do a round of Guess the Song after this?']]) { await guests[g].ask('chat:send', { text: t }); }

const audit = async (p, name, { phone }) => {
  const r = await p.run(isPhone => {
    const seen = e => { const s = getComputedStyle(e), b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth; };
    const root = document.querySelector('dialog[open]') || document.body;
    const small = !isPhone ? [] : [...root.querySelectorAll('button, a[href], input:not([type=radio]):not([type=checkbox]), select')].filter(e => seen(e) && !e.disabled && !e.closest('p') && !e.matches('.skip-link, .line-input, .hit')).map(e => [e.id || e.className || e.textContent.slice(0, 20), e.getBoundingClientRect()]).filter(([, b]) => b.height < 27.5 || b.width < 27.5).map(([n, b]) => `${n} ${Math.round(b.width)}x${Math.round(b.height)}`);
    // Text that is cut off without an ellipsis or a line limit to explain it.
    const cut = [...root.querySelectorAll('h1, h2, h3, b, .btn, .chip, .tabs button')].filter(e => seen(e) && !e.closest('.sr') && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).textOverflow !== 'ellipsis' && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).webkitLineClamp === 'none').map(e => e.textContent.slice(0, 30));
    // Buttons and labels that stick out of the panel, dialog or view they belong to, and views that scroll sideways.
    const out = [...root.querySelectorAll('button, b, p, h1, h2, input, .face')].filter(e => seen(e) && !e.closest('.strip, .chips.scroll, .sr, .hero-line, .floats, #big')).filter(e => { const box = e.closest('.voice, .notice, .chat-form, .panel, dialog, .room, .view, .mini, .nav'); if (!box) return false; const a = e.getBoundingClientRect(), c = box.getBoundingClientRect(); return a.right > c.right + 1 || a.left < c.left - 1; }).map(e => `${e.id || e.className || e.textContent.slice(0, 20)}`);
    for (const v of root.querySelectorAll('.view, .panel, .dlg-body')) if (seen(v) && v.scrollWidth > v.clientWidth + 1) out.push(`${v.id || v.className} scrolls sideways`);
    return { wide: document.documentElement.scrollWidth - innerWidth, small, cut, out };
  }, phone);
  check(r.wide <= 0, name, `${r.wide}px too wide`);
  check(!r.small.length, `${name}, touch targets`, r.small.slice(0, 4).join('; '));
  check(!r.cut.length, `${name}, cut text`, r.cut.slice(0, 4).join('; '));
  check(!r.out.length, `${name}, sticking out`, r.out.slice(0, 4).join('; '));
  if (out) await p.shot(`${out}/${name.replace(/[ ,]+/g, '-')}.png`);
};
const checkAxe = async (p, name) => {
  await p.run(src => { if (!window.axe) (0, eval)(src); }, axe).catch(() => p.send('Runtime.evaluate', { expression: axe }));
  const v = await p.run(async () => (await window.axe.run(document, { resultTypes: ['violations'], rules: { 'meta-viewport': { enabled: true } } })).violations.map(x => `${x.id} [${x.impact}] ${x.nodes.slice(0, 3).map(n => `${n.target.join(' ')} ${(n.any[0]?.message || '').slice(0, 120)}`).join(' | ')}`));
  check(!v.length, `${name}, accessibility`, v.join('\n       '));
};

const SIZES = [[320, 568], [360, 740], [375, 667], [390, 844], [414, 896], [768, 1024], [1024, 768], [1280, 800], [1440, 900]];
const only = (process.env.WIDTHS || '').split(',').filter(Boolean).map(Number), wanted = w => !only.length || only.includes(w);
for (const [w, h] of SIZES.filter(([w]) => wanted(w))) {
  const phone = w < 900, size = `${w}`;
  console.log(`${w} by ${h}`);
  const p = await chrome.person(BASE, { name: '', phone, width: w, height: h, before: "try { indexedDB.deleteDatabase('jamroom') } catch {}" });
  await wait(900);
  await audit(p, `${size} home first`, { phone });
  if (w === 390 || w === 1440) await checkAxe(p, `${size} home`);
  await p.open(`${BASE}/?room=${state.code}`); await wait(700);
  await audit(p, `${size} invite`, { phone });
  if (w === 390) await checkAxe(p, `${size} invite`);
  await p.type('#joinNameInput', 'Sumit'); await p.tap('#joinGo');
  await p.until(() => window.__jam.S.roomCode && window.__jam.audio.currentTime > 0.4, 'music', 15000);
  await wait(1200);
  await audit(p, `${size} room`, { phone });
  if (w === 390 || w === 1440) await checkAxe(p, `${size} room`);
  for (const tab of ['chat', 'queue', 'people', 'play']) {
    await p.tap(`#tab-${tab}`); await wait(500);
    await audit(p, `${size} ${tab}`, { phone });
    if (w === 390 || w === 1440) await checkAxe(p, `${size} ${tab}`);
  }
  for (const v of ['home', 'search', 'library']) {
    await p.run(x => window.__jam.go(x), v); await wait(700);
    await audit(p, `${size} ${v}`, { phone });
    if (w === 390 || w === 1440) await checkAxe(p, `${size} ${v} with music`);
  }
  await p.run(() => window.__jam.go('search')); await p.type('#searchInput', 'terrace'); await wait(900);
  await audit(p, `${size} results`, { phone });
  await p.run(() => window.__jam.go('room')); await wait(300);
  // A video with a title as long as real ones: the picture, the title and the buttons must all fit without scrolling.
  await host.ask('song:add', { track: { src: 'youtube', ref: 'FAKEVIDEO04' }, mode: 'now' });
  await p.until(() => document.querySelector('#nowTitle').textContent.startsWith('Neon Autorickshaw |') && window.__jam.deck() === 'youtube', 'the video');
  if (phone) await p.run(() => document.body.classList.remove('sheet'));
  await wait(900);
  await audit(p, `${size} video`, { phone });
  const fits = await p.run(() => { const b = document.querySelector('#playBtn').getBoundingClientRect(), y = document.querySelector('.yt').getBoundingClientRect(), t = document.querySelector('#nowTitle').getBoundingClientRect(); const over = document.querySelector('.sheet-grip, #side')?.getBoundingClientRect(); return { play: Math.round((innerWidth < 900 && over ? over.top : innerHeight) - b.bottom), video: `${Math.round(y.width)}x${Math.round(y.height)}`, below: Math.round(t.top - y.bottom), title: Math.round(t.height) }; });
  check(fits.play >= 0 && fits.below >= 0, `${size} video: nothing over it, play button in view`, JSON.stringify(fits));
  await host.ask('song:add', { track: song(4), mode: 'now' });
  await p.until(() => window.__jam.deck() === 'audio', 'the song again');
  await wait(400);
  await p.tap('#optionsBtn'); await wait(400);
  await audit(p, `${size} listening options`, { phone });
  if (w === 390) await checkAxe(p, `${size} listening options`);
  await p.run(() => document.querySelector('#listenDialog').close());
  await p.quit();
}
// Host-only screens, once small and once large.
for (const [w, h] of [[360, 740], [1440, 900]].filter(([w]) => wanted(w))) {
  const phone = w < 900;
  const p = await chrome.person(BASE, { name: 'Sumit', face: '🦊', phone, width: w, height: h });
  await p.tap('#startBtn'); await p.until(() => window.__jam.S.roomCode, 'a room'); await wait(500);
  await audit(p, `${w} empty room`, { phone });
  await p.tap('#roomMenuBtn'); await p.run(() => [...document.querySelectorAll('.menu button')][0].click()); await wait(500);
  await audit(p, `${w} settings`, { phone }); await checkAxe(p, `${w} settings`);
  await p.run(() => document.querySelector('#settingsDialog').close());
  await p.tap('#inviteBtn'); await wait(400); await audit(p, `${w} invite dialog`, { phone }); await checkAxe(p, `${w} invite dialog`);
  await p.run(() => document.querySelector('#inviteDialog').close());
  await p.run(() => { window.__jam.socket.emit('song:add', { tracks: [1, 2, 3, 4, 5].map(i => ({ src: 'audius', ref: `fake${i}` })), mode: 'now' }); }); await wait(900);
  await p.run(() => { window.__jam.socket.emit('game:start', { query: 'Trending', mode: 'tap' }); }); await wait(2200);
  await audit(p, `${w} game`, { phone }); await checkAxe(p, `${w} game`);
  await p.tap('#gChoices button'); await wait(700);
  await audit(p, `${w} game answer`, { phone });
  await p.quit();
}
const page = await chrome.person(`${BASE}/privacy`, { phone: true });
await audit(page, 'privacy page', { phone: true }); await checkAxe(page, 'privacy page');
await page.quit();
await chrome.stop(); await server.stop(); music.close();
console.log(failed ? `\n${failed} problem(s), ${passed} fine` : `\nAll ${passed} screen checks passed`);
process.exit(failed ? 1 : 0);

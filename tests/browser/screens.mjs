// The homepage, and every main screen of the app, at nine sizes: nothing may spill sideways, nothing important may be cut off, touch
// targets must be big enough, and axe (an accessibility checker) must find nothing to fix.
//   node tests/browser/screens.mjs [folder for pictures]      (WIDTHS=320,1024 checks only those; PORT=4340 … runs a second one beside it)
import { mkdirSync, readFileSync } from 'node:fs';
import { startChrome } from './chrome.mjs';
import { startFakeMusic } from '../fake-music.mjs';
import { person, startServer, wait } from '../helpers.mjs';

const out = process.argv[2] || '';
if (out) mkdirSync(out, { recursive: true });
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const PORT = Number(process.env.PORT) || 4240, BASE = `http://localhost:${PORT}`;
const music = await startFakeMusic(PORT + 1);
const server = await startServer(PORT, { JAM_FAKE_MUSIC: music.url, PUSH_PUBLIC_KEY: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', PUSH_PRIVATE_KEY: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' });
const chrome = await startChrome({ port: 5137 + PORT, headless: true });
let failed = 0, passed = 0;
const problems = [];
const check = (ok, label, note) => { if (ok) passed++; else { failed++; problems.push(`${label}: ${note}`); console.log(`  FAIL ${label}: ${note}`); } };

// A lively room for the pictures and layouts: long names, votes, chat, someone stopped, someone in their pocket.
const host = person(BASE, 'Asha');
const { state } = await host.create({ face: '💗', roomName: 'Rooftop Sundays with everyone' });
const guests = [];
for (const [n, f] of [['Kabir', '🧡'], ['Meera Krishnamurthy', '💜'], ['Dev', ''], ['Zoya', '🩵'], ['Ishaan', '💚'], ['Nila', '💙']]) { const g = person(BASE, n); await g.join(state.code, { face: f }); guests.push(g); }
const song = i => ({ src: 'audius', ref: `fake${i}` });
await host.ask('room:settings', { repeat: 'one', approval: false });
await host.ask('song:add', { track: song(4), mode: 'now' });
for (const [g, i] of [[0, 2], [1, 7], [2, 0], [0, 10]]) await guests[g].ask('song:add', { track: song(i) });
await guests[3].ask('song:add', { track: { src: 'youtube', ref: 'FAKEVIDEO00' } });
await guests[1].ask('queue:vote', { id: host.room.queue[0].id });
guests[0].socket.emit('presence:status', { status: 'pocket' });
guests[4].socket.emit('presence:status', { status: 'stopped', position: 4 });
for (const [g, t] of [[0, 'this song!! 🔥'], [1, 'whoever added Monsoon Math has excellent taste'], [2, 'queue the slow one next pls'], [0, 'on the metro, phone in my pocket and it’s still going 😭'], [3, '🔥🔥🔥'], [1, '@Asha can we do a round of Guess the Song after this?']]) { await guests[g].ask('chat:send', { text: t }); }

// Group picks and pins on the line, with names long enough to be a nuisance.
const likes = (...n) => n.map(i => ({ src: 'audius', ref: `fake${i}`, title: ['Slow Rain', 'Night Bus Home', 'Marigold', 'Paper Kites'][i], author: ['Mira Vale', 'Kavi Rao', 'The Terrace', 'Anaya Sen'][i] }));
await guests[1].ask('taste:add', { songs: likes(0, 1, 3) }); await guests[0].ask('taste:add', { songs: likes(1, 3) }); await host.ask('taste:add', { songs: likes(3) });
for (const [g, e] of [[0, '🔥'], [1, '🔥'], [2, '💃'], [3, '😭']]) { guests[g].socket.emit('react', { emoji: e }); await wait(700); }
await guests[1].ask('chat:send', { text: 'this part, every single time, makes me want to move to the mountains and never come back', pin: { id: host.room.media.id, at: 6 } });
// A planned party with a long name.
const planner = person(BASE, 'Meera Krishnamurthy');
const { state: party } = await planner.create({ face: '💜', roomName: 'Priyanka’s thirtieth, on the rooftop', plan: { at: Date.now() + 3 * 86400000 + 4000000, tz: 'Asia/Kolkata' } });
for (const [n, f] of [['Kabir', '🧡'], ['Zoya', '🩵'], ['Venkataraghavan', '💚']]) { const g = person(BASE, n); await g.ask('room:rsvp', { code: party.code, name: n, face: f, clientId: g.clientId }); g.close(); }
await planner.ask('song:add', { tracks: [song(1), song(2)] });
const partyLink = `${BASE}/?room=${party.code}&${planner.room.plan.link}`;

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
    // Text that's hard to read: its colour against what's behind it. axe gives up on colours written as oklch, so this measures them.
    const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = c => { dot.clearRect(0, 0, 1, 1); dot.fillStyle = c; dot.fillRect(0, 0, 1, 1); const d = dot.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const mix = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]));
    const light = c => { const [r, g, k] = c.map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * k; };
    const opacity = e => { let o = 1; for (let x = e; x; x = x.parentElement) o *= getComputedStyle(x).opacity; return o; };
    /** What's painted behind an element, or null where a picture or a gradient makes it impossible to say. */
    const behind = (e, x, y) => {
      const pile = document.elementsFromPoint(x, y), layers = [];
      if (!pile.includes(e)) return null; // something lies over it
      for (const l of pile.slice(pile.indexOf(e))) { const s = getComputedStyle(l); if (s.backgroundImage !== 'none' || /^(IMG|VIDEO|CANVAS|IFRAME|svg)$/.test(l.tagName)) return null; const c = rgba(s.backgroundColor); c[3] *= opacity(l); if (c[3]) layers.push(c); if (c[3] > 0.99) break; }
      return layers.reverse().reduce((under, c) => mix(c, under), [0, 0, 0]);
    };
    const dim = [];
    for (const e of root.querySelectorAll('*')) {
      const text = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join('').trim();
      if (!/[\p{L}\p{N}]/u.test(text) || !seen(e) || e.closest('.sr, :disabled, svg, option') || opacity(e) < 1) continue;
      const range = document.createRange(); range.selectNodeContents(e);
      const r = range.getBoundingClientRect(), under = behind(e, r.x + Math.min(r.width / 2, 12), r.y + r.height / 2);
      if (!under) continue;
      const s = getComputedStyle(e), a = light(mix(rgba(s.color), under)), z = light(under), ratio = (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05);
      const size = parseFloat(s.fontSize), large = size >= 24 || (size >= 18.6 && s.fontWeight >= 700);
      if (ratio < (large ? 3 : 4.5) - 0.05) dim.push(`“${text.slice(0, 28)}” ${ratio.toFixed(1)} to 1`);
    }
    return { wide: document.documentElement.scrollWidth - innerWidth, small, cut, out, dim };
  }, phone);
  check(r.wide <= 0, name, `${r.wide}px too wide`);
  check(!r.small.length, `${name}, touch targets`, r.small.slice(0, 4).join('; '));
  check(!r.cut.length, `${name}, cut text`, r.cut.slice(0, 4).join('; '));
  check(!r.out.length, `${name}, sticking out`, r.out.slice(0, 4).join('; '));
  check(!r.dim.length, `${name}, readable text`, r.dim.slice(0, 6).join('; '));
  if (out) await p.shot(`${out}/${name.replace(/[ ,]+/g, '-')}.png`);
};
const checkAxe = async (p, name) => {
  await p.run(src => { if (!window.axe) (0, eval)(src); }, axe).catch(() => p.send('Runtime.evaluate', { expression: axe }));
  const v = await p.run(async () => (await window.axe.run(document, { resultTypes: ['violations'], rules: { 'meta-viewport': { enabled: true } } })).violations.map(x => `${x.id} [${x.impact}] ${x.nodes.slice(0, 3).map(n => `${n.target.join(' ')} ${(n.any[0]?.message || '').slice(0, 120)}`).join(' | ')}`));
  check(!v.length, `${name}, accessibility`, v.join('\n       '));
};

const SIZES = [[320, 568], [360, 740], [375, 667], [390, 844], [414, 896], [768, 1024], [1024, 768], [1280, 800], [1440, 900]];
const only = (process.env.WIDTHS || '').split(',').filter(Boolean).map(Number), wanted = w => !only.length || only.includes(w);
// The homepage, scene by scene: everything is inside the window, nothing lies over anything else, and a finger finds what it's after.
for (const [w, h] of [...SIZES, [844, 390], [1920, 1080]].filter(([w]) => wanted(w))) {
  const phone = w < 900, p = await chrome.person(`${BASE}/welcome`, { phone, width: w, height: h });
  console.log(`${w} by ${h}, the homepage`);
  for (const scene of ['room', 'second', 'night', 'air', 'start']) {
    const name = `${w} by ${h} homepage, ${scene}`;
    await p.run(id => document.getElementById(id).scrollIntoView({ behavior: 'instant' }), scene); await wait(600);
    if (scene === 'start') { await p.type('.start [data-is=name]', 'Venkataraghavan Subram'); await wait(400); }
    await audit(p, name, { phone });
    const r = await p.run((id, isPhone) => {
      const there = e => { const b = e.getBoundingClientRect(); for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.visibility === 'hidden' || s.opacity < 0.05) return false; } return b.width > 0 && b.height > 0 && (!e.matches('.note') || !!e.textContent.trim()); };
      const parts = [...document.querySelectorAll('.wordmark, .corner'), ...document.getElementById(id).querySelectorAll('h1, .under, .clockline, .pill, .note, .trio .phone, .line, .tv, .label, .cloud, .near .phone')].filter(there).map(e => [e.className.baseVal ?? (e.className || e.tagName), e.getBoundingClientRect()]);
      const fingers = [...document.querySelectorAll('.wordmark, .corner button'), ...document.getElementById(id).querySelectorAll('button, input')].filter(there).map(e => [e.id || e.dataset.is || e.className || e.tagName, e.getBoundingClientRect()]);
      return {
        over: parts.flatMap(([a, r], i) => parts.slice(i + 1).filter(([, q]) => r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1).map(([b]) => `${a} and ${b}`)),
        // (on a phone, the outer two of the three phones reach out of the screen)
        beyond: parts.filter(([n, r]) => r.top < -1 || r.bottom > innerHeight + 1 || ((r.left < -1 || r.right > innerWidth + 1) && !(isPhone && id === 'second' && n === 'phone'))).map(([n, r]) => `${n} ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`),
        small: fingers.filter(([, r]) => r.height < 43.5 || r.width < 43.5).map(([n, r]) => `${n} ${Math.round(r.width)}x${Math.round(r.height)}`),
        shown: parts.length,
      };
    }, scene, phone);
    check(!r.over.length, `${name}, nothing lies over anything`, r.over.join('; '));
    check(!r.beyond.length && r.shown > 1, `${name}, all of it is in the window`, `${r.shown} parts; ${r.beyond.join('; ')}`);
    check(!r.small.length, `${name}, keys of 44 points`, r.small.join('; '));
    if (w === 390 || w === 1440) await checkAxe(p, name);
  }
  check(!p.errors.length, `${w}, no errors on the homepage`, p.errors.join(' | ').slice(0, 400)); await p.quit();
}
for (const [w, h] of SIZES.filter(([w]) => wanted(w))) {
  const phone = w < 900, size = `${w}`;
  console.log(`${w} by ${h}`);
  const p = await chrome.person(`${BASE}/jam`, { name: '', phone, width: w, height: h, before: "try { indexedDB.deleteDatabase('jamroom') } catch {}" });
  await wait(900);
  await audit(p, `${size} home first`, { phone });
  if (w === 390 || w === 1440) await checkAxe(p, `${size} home`);
  // Nothing on Home lies over anything else: with no name, one that's being typed, and one that's known, short and long.
  const apart = async what => {
    const over = await p.run(() => {
      const list = ['#heroTitle', '#heroText', '#lightPick', '#heroBars .seat', '#nameFirst', '#startBtn', '#codeForm'].map(s => [s, document.querySelector(s)]).filter(([, e]) => e?.offsetParent).map(([s, e]) => [s, e.getBoundingClientRect()]);
      return list.flatMap(([a, r], i) => list.slice(i + 1).filter(([, q]) => r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1).map(([b]) => `${a} and ${b}`));
    });
    check(!over.length, `${size} home, nothing lies over anything, ${what}`, over.join('; '));
  };
  await apart('no name');
  for (const name of ['Sumit', 'Venkataraghavan Subramaniam']) { await p.run(v => { const i = document.querySelector('#nameInput'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); }, name.slice(0, 24)); await wait(250); await apart(`typing ${name}`); }
  await p.run(() => { localStorage.setItem('jam:name', 'Sumit'); }); await p.open(BASE); await wait(700); await apart('a name that’s known');
  await p.run(() => { localStorage.removeItem('jam:name'); }); await p.open(`${BASE}/jam`); await wait(500);
  await p.run(() => document.querySelector('#navMe').click()); await wait(500);
  await audit(p, `${size} you`, { phone });
  await p.run(() => document.querySelector('#dataBtn').click()); await p.until(() => document.querySelectorAll('.data-row').length > 8, 'what is saved'); await wait(900);
  await p.run(() => { document.querySelector('.data-row').open = true; }); await wait(300);
  await audit(p, `${size} everything that is saved`, { phone });
  if (w === 390 || w === 1440) await checkAxe(p, `${size} everything that is saved`);
  await p.open(`${BASE}/?room=${state.code}`); await wait(700);
  await audit(p, `${size} invite`, { phone });
  if (w === 390) await checkAxe(p, `${size} invite`);
  await p.type('#joinNameInput', 'Sumit'); await p.tap('#joinGo');
  await p.until(() => window.__jam.S.roomCode && window.__jam.audio.currentTime > 0.4, 'music', 15000);
  await wait(1200);
  await audit(p, `${size} room`, { phone });
  if (w === 390 || w === 1440) await checkAxe(p, `${size} room`);
  await p.tap('#reactBtn'); await wait(400); await audit(p, `${size} reactions`, { phone }); await p.tap('#reactBtn'); await wait(200);
  for (const tab of ['chat', 'queue', 'people', 'play']) {
    await p.tab(tab); await wait(500);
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
  // Two moments without music, each with one button that brings it back: my own pause, and a page that was refreshed.
  await p.run(() => document.querySelector('#syncBtn').click()); await wait(500);
  await audit(p, `${size} listening on this device`, { phone });
  await p.tap('#pauseMe'); await p.until(() => !document.querySelector('#notice').hidden, 'my own pause'); await wait(300);
  await audit(p, `${size} paused just for me`, { phone });
  if (w === 390 || w === 1440) await checkAxe(p, `${size} paused just for me`);
  await p.tap('#noticeActions button'); await p.until(() => !window.__jam.audio.paused, 'the music again');
  await p.open(await p.run(() => location.href));
  await p.until(() => !document.querySelector('#notice').hidden && document.querySelector('#noticeText').textContent.includes('goes on without you'), 'the browser asking for a tap', 15000); await wait(300);
  await audit(p, `${size} needs a tap`, { phone });
  if (w === 390 || w === 1440) await checkAxe(p, `${size} needs a tap`);
  await p.tap('#noticeActions button'); await p.until(() => !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.3, 'the music after the tap');
  // On air, with a hand up: one more row in the room.
  await host.ask('show:start'); await guests[1].ask('show:ask');
  await p.until(() => !document.querySelector('#onAir').hidden, 'the lamp'); await wait(300);
  await audit(p, `${size} on air`, { phone });
  if (w === 390) await checkAxe(p, `${size} on air`);
  await host.ask('show:end'); await wait(200);
  // The dance floor, with a crowd.
  await p.more('Dance floor');
  await p.until(() => document.querySelectorAll('.dancer').length > 6, 'the dance floor'); await wait(1200);
  await audit(p, `${size} dance floor`, { phone });
  if (w === 390 || w === 1440) await checkAxe(p, `${size} dance floor`);
  await p.tap('#floorClose'); await wait(200);
  await p.tap('#syncBtn'); await wait(400);
  await audit(p, `${size} listening options`, { phone });
  if (w === 390) await checkAxe(p, `${size} listening options`);
  await p.run(() => document.querySelector('#listenDialog').close());
  check(!p.errors.length, `${w}, no errors on the page`, p.errors.join(' | ').slice(0, 400)); await p.quit();
  // A party: the invite, saying yes, the shelf on Home, and the waiting room.
  const g = await chrome.person(partyLink, { name: '', phone, width: w, height: h });
  await g.until(() => !document.querySelector('#joinDate').hidden, 'the party invite'); await wait(500);
  await audit(g, `${size} party invite`, { phone });
  if (w === 390 || w === 1440) await checkAxe(g, `${size} party invite`);
  await g.type('#joinNameInput', 'Sumit'); await g.tap('#joinGo');
  await g.until(() => !document.querySelector('#joinYes').hidden, 'being on the list'); await wait(300);
  await audit(g, `${size} party yes`, { phone });
  await g.tap('#joinDialog [data-close]'); await wait(400);
  // Friends on Home: one listening, one with a long name, one away.
  await g.run(() => localStorage.setItem('jam:friends', JSON.stringify([['a', 'Kabir', '🧡'], ['b', 'Venkataraghavan', '💚'], ['c', 'Zoya', '🩵']].map(([k, name, face]) => ({ key: k.repeat(32), pid: `friend-${k}-00000`.slice(0, 12), name, face, at: 1 })))));
  await g.open(partyLink.replace('/?', '/?x=1&').replace('room=', 'none=')); await wait(900);
  const pals = [person(BASE, 'Kabir'), person(BASE, 'Venkataraghavan')];
  await pals[0].ask('friends:hello', { keys: ['a'.repeat(32)], name: 'Kabir', face: '🧡', state: { room: 'Terrace', people: 3, playing: true, open: 'ask', song: { title: 'Neon Autorickshaw, the very long rooftop version', author: 'Delhi Static' } } });
  await pals[1].ask('friends:hello', { keys: ['b'.repeat(32)], name: 'Venkataraghavan', face: '💚', state: { open: 'ask' } });
  await g.until(() => document.querySelectorAll('.friend-face.on').length === 2, 'friends online'); await wait(300);
  await audit(g, `${size} home with a party`, { phone });
  pals.forEach(x => x.close());
  if (w === 390) await checkAxe(g, `${size} home with a party`);
  await g.tap('#partyCards .hit'); await g.tap('#joinWait');
  await g.until(() => document.body.classList.contains('waiting'), 'the waiting room'); await wait(700);
  await audit(g, `${size} waiting room`, { phone });
  if (w === 390 || w === 1440) await checkAxe(g, `${size} waiting room`);
  check(!g.errors.length, `${w}, no errors at the party`, g.errors.join(' | ').slice(0, 400)); await g.quit();
}
// Host-only screens, twice small and once large.
for (const [w, h] of [[320, 568], [360, 740], [1440, 900]].filter(([w]) => wanted(w))) {
  const phone = w < 900;
  const p = await chrome.person(BASE, { name: 'Sumit', face: '💗', phone, width: w, height: h });
  await p.tap('#startBtn'); await p.until(() => window.__jam.S.roomCode, 'a room'); await wait(500);
  await audit(p, `${w} empty room`, { phone });
  await p.more('Room settings'); await wait(500);
  await audit(p, `${w} settings`, { phone }); await checkAxe(p, `${w} settings`);
  await p.run(() => document.querySelector('#settingsDialog').close());
  await p.more('Guess the song'); await wait(400); await audit(p, `${w} setting up a game`, { phone }); await checkAxe(p, `${w} setting up a game`);
  await p.more('Watch a film together'); await wait(400); await audit(p, `${w} a film`, { phone }); await checkAxe(p, `${w} a film`);
  await p.run(() => { document.querySelector('#filmDialog').close(); if (document.body.classList.contains('sheet')) history.back(); }); await wait(500);
  await p.tap('#inviteBtn'); await wait(400); await audit(p, `${w} invite dialog`, { phone }); await checkAxe(p, `${w} invite dialog`);
  await p.run(() => document.querySelector('#inviteDialog').close());
  await p.tap('#inviteBtn'); await p.tap('#inviteCall'); await wait(500); await audit(p, `${w} call people back`, { phone }); await checkAxe(p, `${w} call people back`);
  await p.run(() => document.querySelector('#callDialog').close());
  await p.run(() => { window.__jam.socket.emit('song:add', { tracks: [1, 2, 3, 4, 5].map(i => ({ src: 'audius', ref: `fake${i}` })), mode: 'now' }); }); await wait(900);
  await p.run(() => { window.__jam.socket.emit('game:start', { query: 'Trending', mode: 'tap' }); }); await wait(2200);
  await audit(p, `${w} game`, { phone }); await checkAxe(p, `${w} game`);
  await p.tap('#gChoices button'); await wait(700);
  await audit(p, `${w} game answer`, { phone });
  await p.run(() => new Promise(r => window.__jam.socket.timeout(4000).emit('game:stop', {}, r))); await wait(500);
  await p.run(() => { document.body.classList.remove('sheet'); window.__jam.go('room'); }); await wait(400);
  await p.run(() => new Promise(r => window.__jam.socket.emit('reels:start', { topic: 'funny' }, r))); await p.until(() => window.__jam.reels()?.playing, 'a reel'); await wait(400);
  await audit(p, `${w} reels`, { phone }); await checkAxe(p, `${w} reels`);
  await p.tap('#reelsClose'); await wait(500);
  await p.more('Loud mode');
  await p.until(() => !document.querySelector('#loudView').hidden, 'loud mode'); await wait(500);
  await audit(p, `${w} loud mode`, { phone }); await checkAxe(p, `${w} loud mode`);
  await p.tap('#loudAdd'); await wait(300); await audit(p, `${w} loud mode, add a phone`, { phone });
  await p.tap('#loudClose'); await wait(300);
  // Planning a party, and its host's waiting room.
  await p.more('Leave room'); await wait(500);
  if (await p.run(() => document.querySelector('#recapDialog').open)) { await audit(p, `${w} recap`, { phone }); await checkAxe(p, `${w} recap`); await p.tap('#recapLeave'); }
  await p.until(() => !window.__jam.S.roomCode, 'having left');
  await p.tap('#navStart'); await wait(500); await audit(p, `${w} ways to start`, { phone }); await checkAxe(p, `${w} ways to start`);
  await p.run(() => document.querySelector('#startDialog').close()); await wait(200);
  await p.start('No internet'); await wait(500);
  await audit(p, `${w} jam without internet`, { phone }); await checkAxe(p, `${w} jam without internet`);
  await p.run(() => document.querySelector('#offlineDialog').close()); await wait(200);
  await p.start('Plan a party'); await wait(500);
  await audit(p, `${w} plan a party`, { phone }); await checkAxe(p, `${w} plan a party`);
  await p.type('#partyName', 'Saturday on the terrace with cousins'); await p.tap('#partyGo');
  await p.until(() => document.querySelector('#inviteDialog').open, 'the invite'); await wait(400);
  await audit(p, `${w} party invite dialog`, { phone });
  await p.run(() => document.querySelector('#inviteDialog').close()); await wait(500);
  await audit(p, `${w} my party`, { phone });
  check(!p.errors.length, `${w}, no errors on the page`, p.errors.join(' | ').slice(0, 400)); await p.quit();
}
const page = await chrome.person(`${BASE}/privacy`, { phone: true });
await audit(page, 'privacy page', { phone: true }); await checkAxe(page, 'privacy page');
await page.open(`${BASE}/app`); await audit(page, 'app page', { phone: true }); await checkAxe(page, 'app page');
await page.quit();
await chrome.stop(); await server.stop(); music.close();
console.log(failed ? `\n${failed} problem(s), ${passed} fine` : `\nAll ${passed} screen checks passed`);
process.exit(failed ? 1 : 0);

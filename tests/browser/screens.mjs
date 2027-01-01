// Every screen, at nine sizes and more (375 by 553 is an iPhone SE with Safari's bars): nothing may spill sideways, nothing may be cut off or lie under something else, every key must
// be big enough for a thumb (44 points), words must be readable, and axe (an accessibility checker) must find nothing to fix.
//   node tests/browser/screens.mjs [folder for pictures]
//   PARTS=front,room,party,host,pages checks only those; WIDTHS=320,1024 only those widths; PORT=4340 … runs a second one beside it
import { mkdirSync, readFileSync } from 'node:fs';
import { startChrome } from './chrome.mjs';
import { startFakeMusic } from '../fake-music.mjs';
import { person, startServer, wait } from '../helpers.mjs';

const out = process.argv[2] || '';
if (out) mkdirSync(out, { recursive: true });
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const PORT = Number(process.env.PORT) || 4240, BASE = `http://localhost:${PORT}`;
const music = await startFakeMusic(PORT + 1);
const server = await startServer(PORT, { JAM_FAKE_MUSIC: music.url, SUPABASE_URL: BASE, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', // (with a place for reports to go)
  PUSH_PUBLIC_KEY: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', PUSH_PRIVATE_KEY: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' });
const chrome = await startChrome({ port: 5137 + PORT, headless: true });
let failed = 0, passed = 0;
const check = (ok, label, note) => { if (ok) passed++; else { failed++; console.log(`  FAIL ${label}: ${note}`); } };
const list = (name, all) => { const only = (process.env[name] || '').split(',').filter(Boolean); return all.filter(x => !only.length || only.includes(String(Array.isArray(x) ? x[0] : x))); };
const parts = list('PARTS', ['front', 'room', 'party', 'host', 'pages']), part = name => parts.includes(name);
const SIZES = list('WIDTHS', [[320, 568], [360, 740], [375, 553], [390, 844], [414, 896], [768, 1024], [1024, 768], [1280, 800], [1440, 900]]);

const song = i => ({ src: 'audius', ref: `fake${i}` });

// ---------- what's looked at on every screen ----------
const audit = async (p, name, { phone, inner = '', tray = '' }) => {
  const r = await p.run((isPhone, inner, tray) => {
    const seen = e => { const s = getComputedStyle(e), b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth && e.checkVisibility({ opacityProperty: true }); };
    const root = (inner && document.querySelector(inner)) || [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
    const called = e => e.id || e.dataset.word || e.className.baseVal || e.className || e.textContent.trim().slice(0, 20) || e.tagName;
    /** The part of an element that can be seen: what its scrolling boxes leave of it. */
    const open = e => { let { left, top, right, bottom } = e.getBoundingClientRect(); for (let x = e.parentElement; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue; const b = x.getBoundingClientRect(); left = Math.max(left, b.left); top = Math.max(top, b.top); right = Math.min(right, b.right); bottom = Math.min(bottom, b.bottom); } return { left: Math.max(left, 0), top: Math.max(top, 0), right: Math.min(right, innerWidth), bottom: Math.min(bottom, innerHeight) }; };
    // How much of the glass belongs to a key: a finger goes out from its middle until it's on something else. (What's drawn may be smaller.)
    const small = [], under = [];
    for (const e of root.querySelectorAll('button, a[href], input, select, summary')) {
      if (!seen(e) || e.disabled || e.matches('.skip-link, [type=file]') || e.closest('.sr, [inert]') || (e.matches('a') && e.closest('p'))) continue; // (a link in a sentence is as tall as its line)
      const at = open(e), x = (at.left + at.right) / 2, y = (at.top + at.bottom) / 2, whole = e.getBoundingClientRect();
      if (at.right - at.left < whole.width - 1 || at.bottom - at.top < whole.height - 1) continue; // half out of its list: scrolling brings it
      const label = e.closest('label') || (e.id ? root.querySelector(`label[for="${e.id}"]`) : null);
      const mine = (px, py) => { const t = document.elementFromPoint(px, py); return !!t && (e.contains(t) || !!label?.contains(t)); };
      if (e.matches('.hit')) { if (isPhone && (whole.height < 43.5 || whole.width < 43.5)) small.push(`${called(e.parentElement)} ${Math.round(whole.width)}x${Math.round(whole.height)}`); continue; } // the row under its other keys
      if (!mine(x, y)) { const t = document.elementFromPoint(x, y); if (t && !t.contains(e) && !(tray && t.closest(tray)) && !(e.closest('.view:not(.room), .panel, .dlg-body') && t.closest('.mini, .place-head, .search-head'))) under.push(`${called(e)} under ${called(t)}`); continue; }
      if (!isPhone) continue;
      const reach = (dx, dy) => { let n = 0; while (n < 44 && mine(x + dx * (n + 1), y + dy * (n + 1))) n++; return n; };
      const edge = [whole.top + 1, whole.bottom - 1].map(py => document.elementFromPoint(x, py));
      if (edge.some(t => t && !e.contains(t) && !e.closest('.mini, .place-head, .search-head') && t.closest('.mini, .place-head, .search-head'))) continue; // half under what stays while the page scrolls
      const w = reach(-1, 0) + reach(1, 0) + 1, h = reach(0, -1) + reach(0, 1) + 1, lid = tray && document.querySelector(tray).getBoundingClientRect();
      if (lid && whole.left < lid.right && whole.right > lid.left && whole.top < lid.bottom && whole.bottom > lid.top && !e.closest(tray)) continue; // what was opened lies over a part of it
      if (w < 43.5 || h < 43.5) small.push(`${called(e)} ${w}x${h}`);
    }
    // Text that is cut off without an ellipsis or a line limit to explain it.
    const cut = [...root.querySelectorAll('h1, h2, h3, b, .btn, .chip, .tabs button')].filter(e => seen(e) && !e.closest('.sr') && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).textOverflow !== 'ellipsis' && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).webkitLineClamp === 'none').map(e => e.textContent.slice(0, 30));
    // Keys and labels that stick out of the panel, dialog or view they belong to, and views that scroll sideways.
    const out = [...root.querySelectorAll('button, b, p, h1, h2, input, .face')].filter(e => seen(e) && !e.closest('.strip, .chips.scroll, .sr, .floats, #big, .hall, .f-people')).filter(e => { const box = e.closest('.voice, .notice, .chat-form, .panel, dialog, .room, .view, .mini, .front'); if (!box) return false; const a = e.getBoundingClientRect(), c = box.getBoundingClientRect(); return a.right > c.right + 1 || a.left < c.left - 1; }).map(e => `${e.id || e.className || e.textContent.slice(0, 20)}`);
    for (const v of root.querySelectorAll('.view, .panel, .dlg-body, .f-scenes, .room')) if (seen(v) && v.scrollWidth > v.clientWidth + 1 && getComputedStyle(v).overflowX !== 'hidden' && getComputedStyle(v).overflowX !== 'clip') out.push(`${v.id || v.className} scrolls sideways`);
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
      if (!/[\p{L}\p{N}]/u.test(text) || !seen(e) || e.closest('.sr, :disabled, svg, option, .f-who') || opacity(e) < 1) continue; // ("You" is written on a light)
      const range = document.createRange(); range.selectNodeContents(e);
      const r = range.getBoundingClientRect(), under = behind(e, r.x + Math.min(r.width / 2, 12), r.y + r.height / 2);
      if (!under) continue;
      const s = getComputedStyle(e), a = light(mix(rgba(s.color), under)), z = light(under), ratio = (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05);
      const size = parseFloat(s.fontSize), large = size >= 24 || (size >= 18.6 && s.fontWeight >= 700);
      if (ratio < (large ? 3 : 4.5) - 0.05) dim.push(`“${text.slice(0, 28)}” ${ratio.toFixed(1)} to 1`);
    }
    return { wide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth, small, under, cut, out, dim };
  }, phone, inner, tray);
  check(r.wide <= 0, name, `${r.wide}px too wide`);
  check(!r.small.length, `${name}, big enough for a thumb`, r.small.slice(0, 8).join('; '));
  check(!r.under.length, `${name}, keys that can be reached`, r.under.slice(0, 4).join('; '));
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
/** Things that stand side by side, none of them over another, and all of them in the window. */
const apart = async (p, name, selectors, { beyond = '' } = {}) => {
  const r = await p.run((selectors, free) => {
    const there = e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < innerHeight && e.checkVisibility({ visibilityProperty: true }) && [...function* up(x) { for (; x; x = x.parentElement) yield x; }(e)].every(x => getComputedStyle(x).opacity > 0.05) && (!e.matches('p, output') || !!e.textContent.trim()); };
    const parts = [...document.querySelectorAll(selectors)].filter(there).map(e => [e.id || e.className.baseVal || e.className || e.tagName, e.getBoundingClientRect(), !!free && e.matches(free)]);
    return {
      over: parts.flatMap(([a, r], i) => parts.slice(i + 1).filter(([, q]) => r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1).map(([b]) => `${a} and ${b}`)),
      beyond: parts.filter(([, r, free]) => !free && (r.top < -1 || r.bottom > innerHeight + 1 || r.left < -1 || r.right > innerWidth + 1)).map(([n, r]) => `${n} ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`),
      shown: parts.length,
    };
  }, selectors, beyond);
  check(!r.over.length, `${name}, nothing lies over anything`, r.over.join('; '));
  check(!r.beyond.length && r.shown > 0, `${name}, all of it is in the window`, `${r.shown} parts; ${r.beyond.join('; ')}`);
};

// ---------- the first screen: on the homepage, and in the app ----------
const type = (p, selector, text) => p.run((s, v) => { const i = document.querySelector(s); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); }, selector, text);
const HEADS = '.f-wordmark, .f-me, .mini', SCENE = {
  room: '.f-room h1, .f-room .f-under, .f-room .f-clockline, .f-room .f-back, .f-room .f-pill, .f-room .f-note, .f-room .f-plan, .f-room .f-home, .f-corner',
  second: '.f-second .f-trio .f-phone, .f-second .f-line', night: '.f-tv', air: '.f-cloud, .f-near .f-phone, .f-air .f-line, .f-air .f-key', start: '.f-start .f-pill, .f-start .f-note',
};
const scenes = async (p, where, { phone }) => {
  for (const [scene, parts] of Object.entries(SCENE)) {
    const name = `${where}, ${scene}`;
    await p.run(id => document.getElementById(`f-${id}`).scrollIntoView({ behavior: 'instant' }), scene); await wait(450);
    if (scene === 'start') { await type(p, '.f-start [data-is=name]', 'Venkataraghavan Subram'); await wait(300); }
    await audit(p, name, { phone });
    await apart(p, name, `${HEADS}, ${parts}`, { beyond: phone && scene === 'second' ? '.f-phone' : '' }); // (on a phone, the outer two of the three phones reach out of the screen)
    if (/^(390|1440) /.test(where)) await checkAxe(p, name);
  }
};
if (part('front')) for (const [w, h] of [...SIZES, ...list('WIDTHS', [[844, 390], [1920, 1080]])]) {
  const phone = w < 900;
  console.log(`${w} by ${h}, the first screen`);
  const p = await chrome.person(`${BASE}/welcome`, { phone, width: w, height: h });
  await scenes(p, `${w} by ${h} homepage`, { phone });
  check(!p.errors.length, `${w}, no errors on the homepage`, p.errors.join(' | ').slice(0, 400)); await p.quit();
  // The app begins with the same screen, for somebody new, and for somebody known, with a name that's short or as long as it may be.
  const a = await chrome.person(`${BASE}/jam`, { phone, width: w, height: h });
  await a.until(() => window.__jam, 'the app'); await wait(500);
  await scenes(a, `${w} by ${h} app`, { phone });
  for (const name of ['Sumit', 'Venkataraghavan Subramaniam'.slice(0, 24)]) {
    await a.run(n => localStorage.setItem('jam:name', JSON.stringify(n).slice(1, -1)), name); await a.open(`${BASE}/jam`); await a.until(() => window.__jam, 'the app'); await wait(600);
    await audit(a, `${w} by ${h} app, ${name}`, { phone });
    await apart(a, `${w} by ${h} app, ${name}`, `${HEADS}, ${SCENE.room}`);
  }
  // What's theirs: one sheet, and everything that's saved about them.
  await a.tap('#frontMe'); await wait(500);
  await audit(a, `${w} you`, { phone });
  if (w === 390 || w === 1440) await checkAxe(a, `${w} you`);
  await a.tap('#youMe'); await wait(500);
  await audit(a, `${w} name and light`, { phone });
  if (w === 390 || w === 1440) await checkAxe(a, `${w} name and light`);
  await a.tap('#dataBtn'); await a.until(() => document.querySelectorAll('.data-row').length > 8, 'what is saved'); await wait(700);
  await a.run(() => { document.querySelector('.data-row').open = true; }); await wait(300);
  await audit(a, `${w} everything that is saved`, { phone });
  if (w === 390 || w === 1440) await checkAxe(a, `${w} everything that is saved`);
  check(!a.errors.length, `${w}, no errors on the first screen`, a.errors.join(' | ').slice(0, 400)); await a.quit();
}

// ---------- a lively room: long names, votes, chat, somebody stopped, somebody in their pocket ----------
/** Makes this person's phone late whenever the test says so (window.__late, in seconds). */
const LATE = `(() => { const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime'); window.__late = 0;
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { ...d, get() { return window.__late && !this.paused ? Math.max(0, window.__jam.position() - window.__late) : d.get.call(this); } }); })();`;
if (part('room') || part('party')) {
  const host = person(BASE, 'Asha');
  const { state } = await host.create({ face: '💗', roomName: 'Rooftop Sundays with everyone' });
  const guests = [];
  for (const [n, f] of [['Kabir', '🧡'], ['Meera Krishnamurthy', '💜'], ['Dev', ''], ['Zoya', '🩵'], ['Ishaan', '💚'], ['Nila', '💙']]) { const g = person(BASE, n); await g.join(state.code, { face: f }); guests.push(g); }
  await host.ask('room:settings', { repeat: 'one', approval: false });
  await host.ask('song:add', { track: song(4), mode: 'now' });
  for (const [g, i] of [[0, 2], [1, 7], [2, 0], [0, 10]]) await guests[g].ask('song:add', { track: song(i) });
  await guests[3].ask('song:add', { track: { src: 'youtube', ref: 'FAKEVIDEO00' } });
  await guests[1].ask('queue:vote', { id: host.room.queue[0].id });
  guests[0].socket.emit('presence:status', { status: 'pocket' });
  guests[4].socket.emit('presence:status', { status: 'stopped', position: 4 });
  for (const [g, t] of [[0, 'this song!! 🔥'], [1, 'whoever added Monsoon Math has excellent taste'], [2, 'queue the slow one next pls'], [0, 'on the metro, phone in my pocket and it’s still going 😭'], [3, '🔥🔥🔥'], [1, '@Asha can we do a round of Guess the Song after this?']]) { await guests[g].ask('chat:send', { text: t }); await wait(60); }
  // Group picks and pins on the line, with names long enough to be a nuisance.
  const likes = (...n) => n.map(i => ({ src: 'audius', ref: `fake${i}`, title: ['Slow Rain', 'Night Bus Home', 'Marigold', 'Paper Kites'][i], author: ['Mira Vale', 'Kavi Rao', 'The Terrace', 'Anaya Sen'][i] }));
  await guests[1].ask('taste:add', { songs: likes(0, 1, 3) }); await guests[0].ask('taste:add', { songs: likes(1, 3) }); await host.ask('taste:add', { songs: likes(3) });
  for (const [g, e] of [[0, '🔥'], [1, '🔥'], [2, '💃'], [3, '😭']]) { guests[g].socket.emit('react', { emoji: e }); await wait(300); }
  await guests[1].ask('chat:send', { text: 'this part, every single time, makes me want to move to the mountains and never come back', pin: { id: host.room.media.id, at: 6 } });
  // A planned party with a long name.
  const planner = person(BASE, 'Meera Krishnamurthy');
  const { state: party } = await planner.create({ face: '💜', roomName: 'Priyanka’s thirtieth, on the rooftop', plan: { at: Date.now() + 3 * 86400000 + 4000000, tz: 'Asia/Kolkata' } });
  for (const [n, f] of [['Kabir', '🧡'], ['Zoya', '🩵'], ['Venkataraghavan', '💚']]) { const g = person(BASE, n); await g.ask('room:rsvp', { code: party.code, name: n, face: f, clientId: g.clientId }); g.close(); }
  await planner.ask('song:add', { tracks: [song(1), song(2)] });
  const partyLink = `${BASE}/?room=${party.code}&${planner.room.plan.link}`;
  const KEYS = '.room-bar, #nowTitle, #likeBtn, .now-line, .line-bar, .controls > button, .dock, .on-air, #late, #notice';

  for (const [w, h] of SIZES) {
    const phone = w < 900, size = `${w}`, both = w === 390 || w === 1440;
    const look = async (p, what, { more = both, inner, tray } = {}) => { await audit(p, `${size} ${what}`, { phone, inner, tray }); if (more) await checkAxe(p, `${size} ${what}`); };
    const shut = p => p.run(() => { if (document.body.classList.contains('sheet')) history.back(); }).then(() => wait(400)); // the phone's sheet goes down
    if (part('room')) {
      console.log(`${w} by ${h}, a room`);
      const p = await chrome.person(`${BASE}/?room=${state.code}`, { phone, width: w, height: h, before: `${LATE} try { indexedDB.deleteDatabase('jamroom') } catch {}` });
      await wait(700);
      await look(p, 'invite');
      await p.type('#joinNameInput', 'Sumit'); await p.tap('#joinGo');
      await p.until(() => window.__jam.S.roomCode && window.__jam.audio.currentTime > 0.4, 'music', 15000);
      await wait(1200);
      await look(p, 'room'); await apart(p, `${size} room`, KEYS);
      await p.tap('#reactBtn'); await wait(300); await look(p, 'reactions', { more: false, tray: '.reacts' }); await p.tap('#reactBtn'); await wait(200);
      for (const tab of ['chat', 'queue', 'people', 'play']) { await p.tab(tab); await wait(400); await look(p, tab); }
      await shut(p);
      // The other pages, with the music going on in the bar below.
      for (const v of ['home', 'search', 'library']) { await p.run(x => window.__jam.go(x), v); await wait(500); await look(p, `${v} with music`); }
      await p.run(() => window.__jam.go('home')); await wait(200); await apart(p, `${size} home with music`, `${HEADS}, ${SCENE.room}`);
      await p.run(() => window.__jam.go('search')); await p.type('#searchInput', 'terrace'); await wait(700); await look(p, 'results');
      await p.type('#searchInput', 'https://youtu.be/abcdefghijk'); await wait(700); await look(p, 'a pasted video', { more: false });
      await p.run(() => window.__jam.go('room')); await wait(300);
      // This phone is late: a quiet line, and the slider that helps.
      await p.run(() => { window.__late = 0.28; }); await p.until(() => !document.querySelector('#late').hidden, 'the late line', 15000); await wait(300);
      await look(p, 'late'); await apart(p, `${size} late`, KEYS);
      await p.run(() => { window.__late = 0; }); await p.until(() => document.querySelector('#late').hidden, 'being in step again', 15000);
      // Two moments without music, each with one key that brings it back: my own pause, and a page that was refreshed.
      await p.tap('#meBtn'); await p.until(() => !document.querySelector('#notice').hidden, 'my own pause'); await wait(300);
      await look(p, 'paused just for me'); await apart(p, `${size} paused just for me`, KEYS);
      await p.tap('#noticeActions button'); await p.until(() => !window.__jam.audio.paused, 'the music again');
      await p.open(await p.run(() => location.href));
      await p.until(() => !document.querySelector('#notice').hidden && document.querySelector('#noticeText').textContent.includes('goes on without you'), 'the browser asking for a tap', 15000); await wait(300);
      await look(p, 'needs a tap');
      await p.tap('#noticeActions button'); await p.until(() => !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.3, 'the music after the tap');
      // A video with a title as long as real ones: the picture, the title and the keys must all fit without scrolling.
      await host.ask('song:add', { track: { src: 'youtube', ref: 'FAKEVIDEO04' }, mode: 'now' });
      await p.until(() => document.querySelector('#nowTitle').textContent.startsWith('Neon Autorickshaw |') && window.__jam.deck() === 'youtube', 'the video'); await wait(800);
      await look(p, 'video', { more: false });
      if (h < 600) await p.run(() => document.querySelector('#notice .icon')?.click()).then(() => wait(300)); // (the smallest phone scrolls until that's read)
      await apart(p, `${size} video`, `${KEYS}, .yt`);
      await host.ask('song:add', { track: song(4), mode: 'now' });
      await p.until(() => window.__jam.deck() === 'audio', 'the song again'); await wait(300);
      // On air, with a hand up: one more row in the room.
      await host.ask('show:start'); await guests[1].ask('show:ask');
      await p.until(() => !document.querySelector('#onAir').hidden, 'the lamp'); await wait(300);
      await look(p, 'on air', { more: w === 390 }); await apart(p, `${size} on air`, KEYS);
      await host.ask('show:end'); await wait(200);
      // The dance floor, with a crowd.
      await p.more('Dance floor');
      await p.until(() => document.querySelectorAll('.dancer').length > 6, 'the dance floor'); await wait(900);
      await look(p, 'dance floor');
      await p.tap('#floorClose'); await wait(200);
      await p.more('Listening options'); await wait(400);
      await look(p, 'listening options');
      await p.run(() => document.querySelector('#listenDialog').close());
      await p.more('Report this room'); await wait(400); await look(p, 'report');
      await p.run(() => document.querySelector('#reportDialog').close());
      check(!p.errors.length, `${w}, no errors in the room`, p.errors.join(' | ').slice(0, 400)); await p.quit();
    }
    if (part('party')) {
      console.log(`${w} by ${h}, a party`);
      const g = await chrome.person(partyLink, { phone, width: w, height: h });
      await g.until(() => !document.querySelector('#joinDate').hidden, 'the party invite'); await wait(500);
      await look(g, 'party invite');
      await g.type('#joinNameInput', 'Sumit'); await g.tap('#joinGo');
      await g.until(() => !document.querySelector('#joinYes').hidden, 'being on the list'); await wait(300);
      await look(g, 'party yes', { more: false });
      await g.tap('#joinDialog [data-close]'); await wait(300);
      // Friends and a party in "You": one listening, one with a long name, one away. The first screen says that somebody listens.
      await g.run(() => localStorage.setItem('jam:friends', JSON.stringify([['a', 'Kabir', '🧡'], ['b', 'Venkataraghavan', '💚'], ['c', 'Zoya', '🩵']].map(([k, name, face]) => ({ key: k.repeat(32), pid: `friend-${k}-00000`.slice(0, 12), name, face, at: 1 })))));
      await g.open(`${BASE}/jam`); await wait(700);
      const pals = [person(BASE, 'Kabir'), person(BASE, 'Venkataraghavan')];
      await pals[0].ask('friends:hello', { keys: ['a'.repeat(32)], name: 'Kabir', face: '🧡', state: { room: 'Terrace', people: 3, playing: true, open: 'ask', song: { title: 'Neon Autorickshaw, the very long rooftop version', author: 'Delhi Static' } } });
      await pals[1].ask('friends:hello', { keys: ['b'.repeat(32)], name: 'Venkataraghavan', face: '💚', state: { open: 'ask' } });
      await g.until(() => document.querySelector('#frontMe .f-news, #frontMe.f-news, .f-news'), 'the sign that a friend listens'); await wait(200);
      await look(g, 'home with friends', { more: false }); await apart(g, `${size} home with friends`, `${HEADS}, ${SCENE.room}`);
      await g.tap('#frontMe'); await g.until(() => document.querySelectorAll('#friendCards li').length === 3 && document.querySelector('#partyCards .hit'), 'friends and the party'); await wait(400);
      await look(g, 'you with friends and a party');
      pals.forEach(x => x.close());
      await g.tap('#partyCards .hit'); await g.tap('#joinWait');
      await g.until(() => document.body.classList.contains('waiting'), 'the waiting room'); await wait(700);
      await look(g, 'waiting room'); await apart(g, `${size} waiting room`, '.room-bar, #nowTitle, .party, .dock, #clockBig, #clockSmall, #clockRest, #row .seat, #row .spare');
      check(!g.errors.length, `${w}, no errors at the party`, g.errors.join(' | ').slice(0, 400)); await g.quit();
    }
  }
}

// ---------- what a host has, and the other ways to be together ----------
if (part('host')) for (const [w, h] of list('WIDTHS', [[320, 568], [360, 740], [390, 844], [1440, 900]])) {
  const phone = w < 900;
  const p = await chrome.person(`${BASE}/jam`, { name: 'Sumit', face: '💗', phone, width: w, height: h });
  const look = async (what, inner) => { await audit(p, `${w} ${what}`, { phone, inner }); await checkAxe(p, `${w} ${what}`); };
  const shut = (...ids) => p.run(ids => ids.forEach(id => document.querySelector(id).close()), ids).then(() => wait(250));
  const down = () => p.run(() => { if (document.body.classList.contains('sheet')) history.back(); }).then(() => wait(400));
  console.log(`${w} by ${h}, hosting`);
  await p.tap('#startBtn'); await p.until(() => window.__jam.S.roomCode, 'a room'); await wait(1200);
  await look('a room of their own');
  await p.more('Room settings'); await wait(500); await look('settings'); await shut('#settingsDialog');
  await p.more('Guess the song'); await wait(400); await look('setting up a game');
  await p.more('Watch a film together'); await wait(400); await look('a film'); await shut('#filmDialog'); await down();
  await p.tap('#inviteBtn'); await wait(400); await look('invite dialog');
  await p.tap('#inviteCall'); await wait(500); await look('call people back'); await shut('#callDialog');
  await p.run(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));
  // A playlist from somewhere else, and a song that became the wrong one.
  await p.run(() => window.__jam.go('home')); await wait(300); await p.tap('#frontMe'); await wait(400);
  await p.run(() => [...document.querySelectorAll('#youRows button')].find(b => b.textContent.includes('Bring a playlist')).setAttribute('data-wanted', '')); await p.tap('#youRows [data-wanted]');
  await p.until(() => document.querySelector('#bringDialog').open, 'bringing a playlist'); await wait(400);
  await look('bring a playlist');
  await p.tap('#bringPaste summary'); await wait(200);
  await p.type('#bringText', 'Slow Rain - Mira Vale\nA song that nobody has - Nobody At All\nMarigold - The Terrace'); await p.tap('#bringRead'); await p.until(() => !document.querySelector('#bringFound').hidden, 'what was found'); await wait(300); await look('a playlist that was found');
  await p.tap('#bringKeep'); await wait(900); await p.until(() => document.querySelectorAll('#libBody .song').length === 3, 'the playlist'); await p.until(() => document.querySelector('#libBody .tag.none'), 'a song without a match', 20000); await wait(300); await look('a playlist');
  await p.run(() => document.querySelector('#libBody .tag.none').closest('.song').querySelector('.word-key').setAttribute('data-wanted', '')); await p.tap('#libBody .word-key[data-wanted]'); await p.until(() => document.querySelector('#swapDialog').open, 'Swap'); await wait(900); await look('swap'); await shut('#swapDialog');
  await p.run(() => window.__jam.go('room')); await wait(300);
  await p.run(() => { window.__jam.socket.emit('song:add', { tracks: [1, 2, 3, 4, 5].map(i => ({ src: 'audius', ref: `fake${i}` })), mode: 'now' }); }); await wait(900);
  await p.run(() => { window.__jam.socket.emit('game:start', { query: 'Trending', mode: 'tap' }); }); await p.until(() => document.querySelector('#gChoices button'), 'a round', 15000); await wait(700);
  await look('game');
  await p.tap('#gChoices button'); await wait(700);
  await audit(p, `${w} game answer`, { phone });
  await p.run(() => new Promise(r => window.__jam.socket.timeout(4000).emit('game:stop', {}, r))); await wait(500);
  await p.run(() => window.__jam.go('room')); await down();
  await p.run(() => new Promise(r => window.__jam.socket.emit('reels:start', { topic: 'funny' }, r))); await p.until(() => window.__jam.reels()?.playing, 'a reel'); await wait(400);
  await look('reels');
  await p.tap('#reelsClose'); await wait(500);
  await p.more('Loud mode'); await p.until(() => !document.querySelector('#loudView').hidden, 'loud mode'); await wait(500); await look('loud mode');
  await p.tap('#loudAdd'); await wait(300); await audit(p, `${w} loud mode, add a phone`, { phone });
  await p.tap('#loudClose'); await wait(300);
  await p.more('Big screen'); await wait(900); await audit(p, `${w} big screen`, { phone }); await p.key('Escape'); await wait(400);
  await p.run(() => document.querySelector('#bigClose')?.offsetParent && document.querySelector('#bigClose').click()); await wait(300);
  // The picture at the end.
  await p.more('Leave room'); await p.until(() => !window.__jam.S.roomCode, 'having left'); await p.until(() => document.querySelector('#recapDialog').open, 'the picture'); await wait(900); await look('the picture at the end'); await shut('#recapDialog');
  await p.start('No internet'); await wait(500); await look('jam without internet'); await p.tap('#offStart'); await wait(900); await look('jam without internet, the code'); await shut('#offlineDialog');
  await p.run(() => window.__jam.S.offline && document.querySelector('#roomMenuBtn').click()); await wait(300);
  if (await p.run(() => window.__jam.S.offline)) { await p.run(() => [...document.querySelectorAll('#moreBox button')].find(b => /^Leave/.test((b.querySelector('b') || b).textContent)).click()); await p.until(() => !window.__jam.S.roomCode, 'having left that one'); await p.run(() => document.querySelectorAll('dialog[open]').forEach(d => d.close())); }
  // Planning a party, and its host's waiting room.
  await p.start('Plan a party'); await wait(500); await look('plan a party');
  await p.type('#partyName', 'Saturday on the terrace with cousins'); await p.tap('#partyGo');
  await p.until(() => document.querySelector('#inviteDialog').open, 'the invite'); await wait(400);
  await audit(p, `${w} party invite dialog`, { phone }); await shut('#inviteDialog'); await wait(500);
  await look('my party');
  check(!p.errors.length, `${w}, no errors while hosting`, p.errors.join(' | ').slice(0, 400)); await p.quit();
  if (phone) { // the sheet about the lock screen: once, after twelve seconds of music
    const a = await chrome.person(`${BASE}/jam`, { name: 'Sumit', phone, sheet: true, width: w, height: h });
    await a.tap('#startBtn'); await a.until(() => document.querySelector('#lockDialog').open, 'the sheet about the lock screen', 25000); await wait(400);
    await audit(a, `${w} lock screen`, { phone }); await checkAxe(a, `${w} lock screen`); await a.quit();
  }
}
if (part('pages')) {
  const page = await chrome.person(`${BASE}/privacy`, { phone: true });
  for (const name of ['privacy', 'terms', 'contact', 'app', 'offline', 'nothing-here']) { await page.open(`${BASE}/${name}`); await wait(200); await audit(page, `${name} page`, { phone: true }); await checkAxe(page, `${name} page`); }
  await page.quit();
}
await chrome.stop(); await server.stop(); music.close();
console.log(failed ? `\n${failed} problem(s), ${passed} fine` : `\nAll ${passed} screen checks passed`);
process.exit(failed ? 1 : 0);

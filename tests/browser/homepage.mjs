// The first screen (src/front): what somebody new sees at the site's first address (src/welcome), what the app begins with
// (src/features/home), and how people get from there into a room.
// Run by app.mjs, with its people and its server:   xvfb-run -a node tests/browser/app.mjs homepage
const BEAT = 60000 / 92, BAR = 4 * BEAT, ROUND = 16 * BEAT;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

/** Keeps every sound that's started, so a test can ask when it's heard and which part of the music that is. */
const EAR = `(() => { window.__heard = []; const { start } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function (when, offset) { __heard.push({ when, offset, first: this.loopStart, round: this.loopEnd - this.loopStart, buffer: this.buffer, ctx: this.context, page: performance.now(), c: this.context.currentTime }); return start.call(this, when, offset); }; })();`;

export async function homepage({ section, join, check, room, wait, playing, BASE, code, accounts }) {
  if (accounts) return; // a site with accounts has no use for a page that asks for nothing but a name (server/http.js)
  const scene = p => p.run(() => document.querySelector('#front').dataset.scene);
  /** Goes to a scene the way a finger does, and waits until it has settled. */
  const to = async (p, id) => { await p.run(i => document.getElementById(`f-${i}`).scrollIntoView({ behavior: 'instant' }), id); await p.until([i => document.querySelector('#front').dataset.scene === i, id], `the scene “${id}”`); await wait(120); };
  /** The homepage is a page of its own, without the app. Both begin with the same screen. */
  const where = p => p.run(() => (document.querySelector('#f-scenes') ? (window.__jam ? 'app' : 'homepage') : 'elsewhere'));
  const NAME = '.f-room [data-is=name]', CODE = '.f-room [data-is=code]', GO = '.f-room .f-pill button', SAYS = '.f-room .f-note';

  /** On how many of the phones something is drawn that can be seen. */
  const drawn = () => { const all = [...document.querySelectorAll('.f-second canvas')], full = all.filter(c => getComputedStyle(c).visibility === 'visible' && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 200)); return `${full.length} of ${all.length}`; };

  await section('The homepage', async () => {
    const p = await join('', { url: `${BASE}/`, before: EAR });
    await p.painted();
    const what = await p.run(() => ({
      h1: [...document.querySelectorAll('h1')].map(h => h.textContent.trim()), under: document.querySelector('.f-under').textContent, note: document.querySelector('.f-room .f-note').textContent, scenes: [...document.querySelectorAll('.f-scene h1, .f-scene h2')].map(h => h.textContent.trim()),
      fields: [...document.querySelectorAll('.f-room input')].map(i => i.placeholder), button: document.querySelector('.f-room .f-pill button').textContent, off: document.querySelector('.f-room .f-pill button').disabled, links: document.links.length, nav: document.querySelectorAll('nav').length,
      words: document.body.innerText, title: document.title, app: !!window.__jam, you: !!document.querySelector('#frontMe').offsetParent || getComputedStyle(document.querySelector('#frontMe')).display !== 'none',
    }));
    check(what.h1.length === 1 && what.h1[0] === 'Same song, same second.' && what.under === 'Play on your own phone. Hear the same second.' && what.note === 'Any name. Nothing to remember.', 'somebody new is in a dark room, with one line that says what this is', what.h1.join());
    check(what.fields.join() === 'Your name,Room code' && what.button === 'Start' && what.off && what.links === 1 && !what.nav && !what.app && !what.you, 'the only thing it asks for is a name; there’s no menu to look through', `${what.links} link`);
    check(!/sign.?up|sign.?in|password|e-?mail|free|trusted|pricing/i.test(what.words), 'it doesn’t sell anything');
    check(what.scenes.length === 5, 'five scenes', what.scenes.join(', '));
    const plan = await p.run(() => { const f = document.querySelector('.f-room .f-pill').getBoundingClientRect(), b = document.querySelector('#frontPlan').getBoundingClientRect(); return { text: document.querySelector('#frontPlan').textContent, away: Math.round(Math.max(b.top - f.bottom, b.left - f.right, 0)), tall: b.height }; });
    check(plan.text === 'Plan a party' && plan.away < 48 && plan.tall >= 44, '“Plan a party” sits next to Start', `${plan.away} px away`);

    // one clock for everything that moves
    const beat = await p.run(async () => {
      const line = document.querySelector('.f-clockline i'), who = document.querySelector('.f-room .f-who'), read = s => { const [m, r] = document.querySelector(s).textContent.split(':'); return Number(m) * 60000 + Number(r) * 1000; };
      const seen = [], apart = [], until = performance.now() + 2700;
      while (performance.now() < until) { await new Promise(requestAnimationFrame); seen.push({ t: Date.now(), k: Number(who.style.getPropertyValue('--k')), to: Number(line.style.getPropertyValue('--to')) }); apart.push(Math.abs(read('#youClock') - read('#roomClock'))); }
      apart.sort((a, b) => a - b); return { seen, apart: apart.at(-1), mostly: apart[Math.floor(apart.length * 0.8)], clock: read('#roomClock'), at: Date.now() };
    });
    const kicks = beat.seen.filter((x, i, a) => a[i - 1] && x.k > 0.3 && a[i - 1].k <= 0.3).map(x => ({ late: ((x.t % (2 * BEAT)) + 2 * BEAT) % (2 * BEAT), hard: Math.floor(x.t / BEAT) % 4 === 0 }));
    check(kicks.length >= 1 && kicks.every(k => k.late < 90) && kicks.some(k => k.hard), 'the lights come up on the kick, 92 to the minute', kicks.map(k => `${Math.round(k.late)} ms${k.hard ? '!' : ''}`).join(' '));
    const strong = Math.max(...beat.seen.filter(x => Math.floor(x.t / BEAT) % 4 < 2).map(x => x.k)), soft = Math.max(...beat.seen.filter(x => Math.floor(x.t / BEAT) % 4 > 1).map(x => x.k));
    check(strong > 0.9 && soft > 0.4 && soft < 0.62, 'hard on one, softer on three', `${strong.toFixed(2)} and ${soft.toFixed(2)}`);
    check(beat.mostly <= 10 && beat.apart < 60 && Math.abs(beat.clock - (beat.at % (64 * BAR))) < 80, 'the two clocks in the corner stay a few milliseconds apart, and show the room’s time', `${beat.mostly} ms, once ${beat.apart} ms`);

    // the name lights the lamp in the middle
    const lamp = () => p.run(() => { const y = document.querySelector('.f-room .f-you'), b = document.querySelector('.f-room .f-pill button'); return { on: y.classList.contains('on'), label: getComputedStyle(y.querySelector('b')).opacity, light: getComputedStyle(y.querySelector('.f-tube img')).opacity, k: Number(y.style.getPropertyValue('--k')), button: b.textContent, off: b.disabled }; });
    const dark = await lamp();
    await p.type(NAME, 'Asha'); await wait(260);
    const lit = await lamp();
    await p.until(() => Number(document.querySelector('.f-room .f-you').style.getPropertyValue('--k')) > 0.3, 'their light to beat');
    check(!dark.on && dark.light === '0' && dark.label === '0' && dark.k === 0 && lit.on && lit.light === '1' && lit.label === '1' && !lit.off && lit.button === 'Start', 'a name lights the lamp in the middle, and it joins the beat; before that it’s an outline');
    await p.type(CODE, 'A'); const one = await lamp();
    await p.run(s => { const i = document.querySelector(s); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); }, NAME); const none = await lamp();
    check(one.button === 'Join' && !one.off && !none.on && none.button === 'Join', 'one letter of a code, and the button says Join', one.button);
    await p.tap(GO); await wait(80);
    check(await p.text(SAYS) === 'Room codes have 6 letters and numbers.' && await p.run(() => location.pathname) === '/', 'half a code goes nowhere, and it says why', await p.text(SAYS));
    await p.type(CODE, 'ZZZZ99');
    await p.until([s => document.querySelector(s).textContent === 'No room has this code. It may have ended.', SAYS], 'the answer about the code');
    check(true, 'a code that no room has is told while it’s typed');

    // the sound: only after a tap, and on the beat that's seen
    check(await p.run(() => !window.__heard.length && !document.querySelector('audio, video')), 'nothing has made a sound by itself');
    await p.tap('#f-hear');
    await p.until(() => window.__heard.length === 1 && document.querySelector('#f-hear').getAttribute('aria-pressed') === 'true', 'the sound');
    await wait(900);
    const ear = await p.run(() => {
      const h = window.__heard[0], x = h.buffer.getChannelData(0), rate = h.buffer.sampleRate, loud = (a, b) => { let m = 0; for (let i = Math.round(a * rate); i < b * rate; i++) m = Math.max(m, Math.abs(x[i])); return m; }, s = h.ctx.getOutputTimestamp();
      const heardAt = performance.timeOrigin + s.performanceTime + (h.when - s.contextTime) * 1000, read = q => { const [m, r] = document.querySelector(q).textContent.split(':'); return Number(m) * 60000 + Number(r) * 1000; };
      return { inRound: (h.offset - h.first) * 1000, heardAt, round: h.round * 1000, before: loud(h.first - 0.012, h.first - 0.001), after: loud(h.first, h.first + 0.012), apart: Math.abs(read('#youClock') - read('#roomClock')), length: h.buffer.duration, first: h.first };
    });
    let off = (ear.heardAt % ROUND) - ear.inRound; if (off > ROUND / 2) off -= ROUND; if (off < -ROUND / 2) off += ROUND;
    check(Math.abs(ear.round - ROUND) < 0.5 && ear.after > 0.1 && ear.before < 0.02 && ear.length > ear.first + ear.round / 1000, 'the music begins with its kick, and goes round without a gap', `${ear.before.toFixed(3)} before, ${ear.after.toFixed(2)} after`);
    check(Math.abs(off) < 25 && ear.apart < 40, 'what’s heard lands on the beat that’s seen', `${off.toFixed(1)} ms; clocks ${ear.apart} ms apart`);
    await p.tap('#f-hear'); await wait(60);
    check(await p.run(() => document.querySelector('#f-hear').getAttribute('aria-pressed')) === 'false', 'a second tap stops it');
    await p.tap('#f-hear'); const from = Date.now();
    await p.until(() => document.querySelector('#f-hear').getAttribute('aria-pressed') === 'true', 'the sound again'); await wait(300);

    // the scenes: one viewport each, and the keys go through them
    const box = await p.run(() => [...document.querySelectorAll('.f-scene')].map(s => Math.round(s.getBoundingClientRect().height)));
    check(box.length === 5 && box.every(h => h === 900), 'every scene fills the window', box.join());
    await p.run(s => document.querySelector(s).focus(), NAME);
    const way = [];
    for (let i = 0; i < 5; i++) { await p.key('Tab'); way.push(await p.run(() => { const e = document.activeElement, ring = getComputedStyle(e.closest('.f-pill') && e.matches('input') ? e.closest('label') : e); return `${e.dataset.is || e.id || e.textContent}${ring.outlineStyle !== 'none' || ring.boxShadow !== 'none' || e.matches('input') ? '' : ' (no ring)'}`; })); }
    check(way.join() === 'code,startBtn,frontPlan,f-hear,f-late', 'the Tab key gets to everything, the speaker in the corner too, and shows where it is', way.join());
    await to(p, 'room'); await p.run(() => document.activeElement.blur());
    const seen = [await scene(p)];
    for (let i = 0; i < 4; i++) { const was = seen.at(-1); await p.key('PageDown'); await p.until([x => document.querySelector('#front').dataset.scene !== x, was], 'the next scene'); await wait(500); seen.push(await scene(p)); }
    check(seen.join() === 'room,second,night,air,start', 'the keyboard goes from one scene to the next', seen.join());

    // a speaker that's late
    await to(p, 'second');
    check(await p.run(drawn) === '3 of 3', 'three phones with the same waveform');
    const lines = () => p.run(() => [...document.querySelectorAll('.f-second .f-phone')].map(f => [...f.querySelectorAll('.f-by')].filter(b => !b.hidden).map(b => b.textContent).join()));
    const together = await lines();
    await p.run(() => { const s = document.querySelector('#f-late'); s.value = 180; s.dispatchEvent(new Event('input', { bubbles: true })); });
    check(together.join('') === '' && (await lines()).join('|') === '|+180 ms|', 'a Bluetooth speaker that’s late: a number appears on that phone only', (await lines()).join('|'));
    check(await p.run(() => document.querySelector('#f-late').getAttribute('aria-valuetext')) === '180 milliseconds late', 'and somebody who can’t see it is told');

    // the television: one flame and one burst of confetti, on the beat
    await p.run(() => { window.__lands = []; for (const [what, s] of [['flame', '.f-fire'], ['confetti', '.f-burst']]) new MutationObserver(() => { if (!document.querySelector(s).hidden) window.__lands.push([what, Date.now()]); }).observe(document.querySelector(s), { attributeFilter: ['hidden'] }); });
    await to(p, 'night'); await wait(300);
    check(await p.run(() => [...document.querySelectorAll('.f-second canvas')].every(c => getComputedStyle(c).visibility === 'hidden')), 'what’s in the other scenes is put away: a phone has less to do');
    await p.until(() => new Set(window.__lands.map(l => l[0])).size === 2, 'a flame and confetti', 15000);
    const lands = (await p.run(() => window.__lands)).slice(0, 2).map(([what, at]) => [what, Math.round(at % BAR)]);
    check(lands.map(l => l[0]).join() === 'flame,confetti' && lands.every(l => l[1] < 90) && await p.run(() => document.querySelectorAll('.f-crowd .f-who').length) === 5, 'on the television five people dance, and a flame and confetti land on the one', lands.map(l => `${l[0]} ${l[1]} ms after it`).join(', '));
    await p.run(s => { const i = document.querySelector(s); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); }, CODE); // (or the line under it goes on about that code)
    await to(p, 'start'); await wait(400);
    const left = await p.run(() => { const seen = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().bottom > 0 && e.getBoundingClientRect().top < innerHeight; return [...document.querySelectorAll('form, button:not(form button), a, p, .f-corner')].filter(e => seen(e) && (e.matches('form, .f-corner') || e.textContent.trim())).map(e => e.className).join(); });
    check(left === 'f-wordmark,f-pill f-big', 'at the end there’s only the name, once more, and the wordmark', left);
    await wait(Math.max(0, 12900 - (Date.now() - from)));
    check(await p.run(() => document.querySelector('#f-hear').getAttribute('aria-pressed')) === 'false', 'the sound ends by itself after twelve seconds');
  });

  await section('From the homepage into a room', async () => {
    const { host, code: c } = await room([]), art = await host.run(() => window.__jam.S.room.queue?.[0]?.art || window.__jam.plan()?.item?.art || '');
    // Join, with a name
    const kabir = await join('', { url: `${BASE}/`, phone: true });
    await kabir.type(CODE, `${BASE}/r/${c}`); // a whole link does as well
    await kabir.until([s => /: /.test(document.querySelector(s).textContent), SAYS], 'what plays there');
    check(await kabir.run(s => document.querySelector(s).value, CODE) === c && /^Asha’s room: \S/.test(await kabir.text(SAYS)), 'the code of a room says which room it is, and what plays there', await kabir.text(SAYS));
    if (art) { await wait(500); check(await kabir.run(() => !!document.documentElement.style.getPropertyValue('--live')), 'and the page takes the colour of that song', await kabir.run(() => document.documentElement.style.getPropertyValue('--live'))); }
    await kabir.type(NAME, 'Kabir');
    await kabir.tap(GO);
    await kabir.until(() => window.__jam?.S.roomCode, 'Kabir in the room');
    await playing(kabir);
    check(await code(kabir) === c && await kabir.run(() => window.__jam.S.myName) === 'Kabir' && !(await kabir.run(() => document.querySelector('#joinDialog').open)), 'name, code, Join: they’re in the room, with music, and nobody asks again');
    await kabir.run(() => history.back()); await wait(700);
    check(await kabir.run(() => document.body.dataset.view === 'home' && window.__jam?.S.roomCode) === c, '“back” leads from the room to the app’s own first page, never out to the homepage');
    // Join, without a name: the invitation asks for it
    const guest = await join('', { url: `${BASE}/`, phone: true });
    await guest.type(CODE, c.toLowerCase());
    await guest.tap(GO);
    await guest.until(() => document.querySelector('#joinDialog')?.open && window.__jam, 'the invitation');
    check(await guest.run(() => !window.__jam.S.roomCode), 'a code without a name: the invitation asks for it');
    // Start, on a slow line
    const mira = await join('', { url: `${BASE}/`, phone: true }), letIn = await mira.hold(/\/assets\/app\..*\.js$/);
    await mira.type(NAME, 'Mira');
    await mira.key('Enter');
    await mira.until(() => location.pathname === '/' && document.documentElement.classList.contains('early'), 'the app’s page'); await wait(1700);
    check(await mira.run(() => document.documentElement.classList.contains('going') && getComputedStyle(document.querySelector('.app')).visibility === 'hidden' && /Opening the room/.test(getComputedStyle(document.body, '::after').content)), 'on a slow line they don’t see another start page on the way: it says the room is opening');
    await letIn();
    await mira.until(() => window.__jam?.S.roomCode, 'a room of her own', 15000);
    await playing(mira);
    check(await mira.run(() => window.__jam.S.myName === 'Mira' && location.search.includes(`room=${window.__jam.S.roomCode}`) && !document.documentElement.classList.contains('going') && !sessionStorage.getItem('jam:go')), 'a name and Start: they’re in a room of their own, and it has music');
    // who's known
    await mira.run(() => { window.__jam.socket.emit('room:leave', {}); sessionStorage.clear(); });
    await mira.open(`${BASE}/`);
    await mira.until(() => window.__jam, 'the app');
    check(await mira.run(() => location.pathname === '/' && window.__jam.S.myName === 'Mira' && document.querySelector('#nameInput').value === 'Mira' && !document.querySelector('#startBtn').disabled && document.querySelector('.f-room .f-you').classList.contains('on') && !!document.querySelector('#frontMe .face')), 'whoever has been here goes straight to the app the next time. It begins with the same screen, and the name is in the field');
    await mira.open(`${BASE}/welcome`);
    check(await where(mira) === 'homepage' && await mira.run(() => document.querySelector('#nameInput').value) === 'Mira', 'and can still look at the homepage, at /welcome');
    // from another app, or the installed one: that's for the app, not for somebody new
    const page = async (words, agent) => (/\/assets\/welcome\./.test(await (await fetch(`${BASE}/${words}`, { headers: agent ? { 'user-agent': agent } : {} })).text()) ? 'homepage' : 'app');
    check(await page('') === 'homepage' && await page('?utm_source=x') === 'homepage', 'somebody new gets the homepage');
    for (const words of ['?source=app', '?app=90000', '?title=Song&text=https%3A%2F%2Fyoutu.be%2Fabc']) check(await page(words) === 'app', `${words} is for the app`);
    // The other two keys need the app as well.
    for (const [key, opens, says] of [['#frontPlan', '#partyDialog', 'Plan a party'], ['#frontOffline', '#offlineDialog', 'Jam without internet']]) {
      const p = await join('', { url: `${BASE}/`, phone: true });
      await p.type(NAME, 'Dev');
      if (key === '#frontOffline') await to(p, 'air');
      await p.tap(key);
      await p.until([s => window.__jam && document.querySelector(s)?.open, opens], says);
      check(await p.run(() => window.__jam.S.myName === 'Dev' && !sessionStorage.getItem('jam:go')), `“${says}” on the homepage opens just that, and keeps the name`);
      await p.quit();
    }
  });

  await section('The first screen on an iPhone', async () => {
    // There a tap counts for the page it was made on. So somebody new gets the app at once, or Start would lead into a silent room.
    const p = await join('', { url: 'about:blank', phone: true, agent: IPHONE });
    let pages = 0; p.on('Page.frameNavigated', e => { if (!e.frame.parentId) pages++; });
    await p.open(`${BASE}/`); await p.until(() => window.__jam, 'the app');
    const first = await p.run(() => ({ h1: document.querySelector('.f-room h1').textContent, note: document.querySelector('.f-room .f-note').textContent, me: getComputedStyle(document.querySelector('#frontMe')).display, off: document.querySelector('#startBtn').disabled, asks: !!document.querySelector('dialog[open]') }));
    check(pages === 1 && first.h1 === 'Same song, same second.' && first.note === 'Any name. Nothing to remember.' && first.me === 'none' && first.off && !first.asks, 'somebody new on an iPhone sees the very same first screen, and it’s the app already', JSON.stringify(first));
    await p.type(NAME, 'Ira'); await p.tap('#startBtn');
    await playing(p);
    check(pages === 1, 'so the tap on Start is the one that starts the music: nothing more to tap');
  });

  await section('The first screen, standing still', async () => {
    const p = await join('', { url: 'about:blank', phone: true });
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await p.open(`${BASE}/`); await wait(400);
    const state = () => p.run(() => ({ tubes: [...document.querySelectorAll('.f-room .f-who:not(.f-you) .f-tube')].map(t => getComputedStyle(t).transform).join(), line: getComputedStyle(document.querySelector('.f-clockline i')).transform, moving: document.getAnimations().length }));
    const a = await state(); await wait(700); const b = await state();
    check(JSON.stringify(a) === JSON.stringify(b) && /1\.035/.test(a.tubes) && !a.moving, 'for somebody who wants no movement, everything stands still on the strongest beat', a.tubes.slice(0, 40));
    const t = await p.text('#roomClock'); await wait(1200);
    check(await p.text('#roomClock') !== t, 'only the clocks go on, once a second');
    await to(p, 'second');
    check(await p.run(drawn) === '3 of 3', 'and the phones have their waveform');
    await to(p, 'night'); await wait(300);
    check(await p.run(() => ['.f-fire', '.f-burst'].every(s => { const c = document.querySelector(s); return !c.hidden && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 60); })), 'the flame and the confetti hang in the air');
    // and in a room
    await to(p, 'room'); await p.type(NAME, 'Noor'); await p.tap(GO);
    await p.until(() => window.__jam?.S.roomCode, 'a room'); await playing(p); await wait(600);
    const still = () => p.run(() => ({ tubes: [...document.querySelectorAll('#row .tube')].map(t => getComputedStyle(t).transform).join(), lit: [...document.querySelectorAll('#row .seat:not(.dim) .shade')].map(t => getComputedStyle(t).opacity).join(), moving: document.getAnimations().filter(x => x.playState === 'running' && x.effect.getTiming().iterations === Infinity).length }));
    const c = await still(); await wait(500); const d = await still();
    check(JSON.stringify(c) === JSON.stringify(d) && c.lit === '0' && !c.moving, 'in the room as well: the lights are on, and nothing moves', JSON.stringify(c));
  });

  // The last lines of the brief of 1 January 2027, with somebody new, on a phone 390 wide.
  await section('What has to be true in the end', async () => {
    const wide = () => document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth && [...document.querySelectorAll('.f-scenes, .room, .hall')].every(e => e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).overflowX !== 'visible');
    const asha = await join('', { url: `${BASE}/`, phone: true }); await asha.painted();
    const pill = await asha.run(() => { const r = document.querySelector('.f-room .f-pill').getBoundingClientRect(), h = document.querySelector('.f-room h1'); return { top: r.top / innerHeight, bottom: innerHeight - r.bottom, tall: r.height, lines: Math.round(h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight)) }; });
    check(pill.top > 0.66 && pill.bottom >= 0 && pill.tall >= 56 && pill.lines <= 2 && await asha.run(wide), 'at 390 px nothing scrolls sideways, and the name pill is in the thumb zone', `it begins at ${Math.round(pill.top * 100)}% of the height, the headline has ${pill.lines} lines`);
    await asha.type(NAME, 'Asha'); await asha.tap(GO);
    await asha.until(() => window.__jam?.S.roomCode, 'a room'); await playing(asha); await wait(500);
    const moves = await asha.run(async () => { const t = document.querySelector('#row .seat.me .tube'), sizes = new Set(), until = performance.now() + 2600; while (performance.now() < until) { await new Promise(requestAnimationFrame); sizes.add(new DOMMatrix(getComputedStyle(t).transform).a.toFixed(3)); } return { most: Math.max(...sizes), least: Math.min(...sizes) }; });
    check(moves.most > 1.02 && moves.most < 1.04 && moves.least < 1.005 && await asha.run(wide), 'somebody new types a name, starts a room, and sees the capsules move', `from ${moves.least} to ${moves.most}`);
    await asha.tap('#inviteBtn'); await asha.until(() => document.querySelector('#inviteDialog').open, 'the invite');
    const sent = await asha.run(() => new URL(document.querySelector('#inviteDialog [data-app=whatsapp]').href).searchParams.get('text')); // what WhatsApp gets
    const priya = await join('', { url: sent.match(/https?:\S+/)[0], phone: true });
    await priya.until(() => document.querySelector('#joinDialog').open && window.__jam, 'the invitation'); const on = await asha.run(() => window.__jam.S.room.media?.title);
    check(await priya.run(t => document.querySelector('#joinDialog').innerText.includes(t), on), 'the link says which song is on', on);
    await priya.type('#joinNameInput', 'Priya'); await priya.tap('#joinGo'); await playing(priya); await playing(asha);
    const both = await Promise.all([asha, priya].map(p => p.run(() => [window.__jam.S.room.media.id, window.__jam.plan().item.title].join()))), apart = await Promise.all([asha, priya].map(p => p.run(() => Date.now() - window.__jam.audio.currentTime * 1000)));
    check(both[0] === both[1] && await priya.run(wide), 'the friend opens it, says a name, and hears the same song, without searching for anything', `${both[1].split(',')[1]}, ${Math.round(Math.abs(apart[0] - apart[1]))} ms apart`);
  });
}

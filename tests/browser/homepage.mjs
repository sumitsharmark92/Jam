// The homepage (src/welcome): what somebody new sees at the site's first address, and how they get from there into a room.
// Run by app.mjs, with its people and its server:   xvfb-run -a node tests/browser/app.mjs homepage
const BEAT = 60000 / 92, ROUND = 16 * BEAT;

/** Keeps every sound that's started, so a test can ask when it's heard and which part of the music that is. */
const EAR = `(() => { window.__heard = []; const { start } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function (when, offset) { __heard.push({ when, offset, first: this.loopStart, round: this.loopEnd - this.loopStart, buffer: this.buffer, ctx: this.context, page: performance.now(), c: this.context.currentTime }); return start.call(this, when, offset); }; })();`;

export async function homepage({ section, join, check, room, wait, BASE, code, accounts }) {
  if (accounts) return; // a site with accounts has no use for a page that asks for nothing but a name (door.js)
  const scene = p => p.run(() => document.body.dataset.scene);
  /** Goes to a scene the way a finger does, and waits until it has settled. */
  const to = async (p, id) => { await p.run(i => document.getElementById(i).scrollIntoView({ behavior: 'instant' }), id); await p.until(`() => document.body.dataset.scene === '${id}'`, `the scene “${id}”`); await wait(120); };

  /** On how many of the phones something is drawn that can be seen. */
  const drawn = () => { const all = [...document.querySelectorAll('.second canvas')], full = all.filter(c => getComputedStyle(c).visibility === 'visible' && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 200)); return `${full.length} of ${all.length}`; };

  await section('The homepage', async () => {
    const p = await join('', { url: `${BASE}/`, before: EAR });
    await p.painted();
    const what = await p.run(() => ({
      h1: [...document.querySelectorAll('h1')].map(h => h.textContent.trim()), under: document.querySelector('.under').textContent, note: document.querySelector('.note').textContent, scenes: [...document.querySelectorAll('.scene h1, .scene h2')].map(h => h.textContent.trim()),
      fields: [...document.querySelectorAll('.room input')].map(i => i.placeholder), button: document.querySelector('.room .pill button').textContent, off: document.querySelector('.room .pill button').disabled, links: document.links.length, nav: document.querySelectorAll('nav').length,
      words: document.body.innerText, title: document.title, app: !!window.__jam,
    }));
    check(what.h1.length === 1 && what.h1[0] === 'Same song, same second.' && what.under === 'Play on your own phone. Hear the same second.' && what.note === 'Any name. Nothing to remember.', 'somebody new is in a dark room, with one line that says what this is', what.h1.join());
    check(what.fields.join() === 'Your name,Room code' && what.button === 'Start' && what.off && what.links === 1 && !what.nav && !what.app, 'the only thing it asks for is a name; there’s no menu to look through', `${what.links} link`);
    check(!/sign.?up|sign.?in|password|e-?mail|free|trusted|pricing/i.test(what.words), 'it doesn’t sell anything');
    check(what.scenes.length === 5, 'five scenes', what.scenes.join(', '));

    // one clock for everything that moves
    const beat = await p.run(async () => {
      const line = document.querySelector('.clockline i'), who = document.querySelector('.room .who'), read = s => { const [m, r] = document.querySelector(s).textContent.split(':'); return Number(m) * 60000 + Number(r) * 1000; };
      const seen = [], apart = [], until = performance.now() + 2700;
      while (performance.now() < until) { await new Promise(requestAnimationFrame); seen.push({ t: Date.now(), k: Number(who.style.getPropertyValue('--k')), to: Number(line.style.getPropertyValue('--to')) }); apart.push(Math.abs(read('#youClock') - read('#roomClock'))); }
      apart.sort((a, b) => a - b); return { seen, apart: apart.at(-1), mostly: apart[Math.floor(apart.length * 0.8)], clock: read('#roomClock'), at: Date.now() };
    });
    const kicks = beat.seen.filter((x, i, a) => a[i - 1] && x.k > 0.3 && a[i - 1].k <= 0.3).map(x => ({ late: ((x.t % (2 * BEAT)) + 2 * BEAT) % (2 * BEAT), hard: Math.floor(x.t / BEAT) % 4 === 0 }));
    check(kicks.length >= 1 && kicks.every(k => k.late < 90) && kicks.some(k => k.hard), 'the lights come up on the kick, 92 to the minute', kicks.map(k => `${Math.round(k.late)} ms${k.hard ? '!' : ''}`).join(' '));
    const strong = Math.max(...beat.seen.filter(x => Math.floor(x.t / BEAT) % 4 < 2).map(x => x.k)), soft = Math.max(...beat.seen.filter(x => Math.floor(x.t / BEAT) % 4 > 1).map(x => x.k));
    check(strong > 0.9 && soft > 0.4 && soft < 0.62, 'hard on one, softer on three', `${strong.toFixed(2)} and ${soft.toFixed(2)}`);
    check(beat.mostly <= 10 && beat.apart < 60 && Math.abs(beat.clock - (beat.at % (64 * 4 * BEAT))) < 80, 'the two clocks in the corner stay a few milliseconds apart, and show the room’s time', `${beat.mostly} ms, once ${beat.apart} ms`);

    // the name lights the lamp in the middle
    const lamp = () => p.run(() => { const y = document.querySelector('.room .you'), b = document.querySelector('.room .pill button'); return { on: y.classList.contains('on'), label: getComputedStyle(y.querySelector('b')).opacity, light: getComputedStyle(y.querySelector('.tube img')).opacity, k: Number(y.style.getPropertyValue('--k')), button: b.textContent, off: b.disabled }; });
    const dark = await lamp();
    await p.type('.room [data-is=name]', 'Asha'); await wait(260);
    const lit = await lamp();
    await p.until(() => Number(document.querySelector('.room .you').style.getPropertyValue('--k')) > 0.3, 'their light to beat');
    check(!dark.on && dark.light === '0' && dark.label === '0' && dark.k === 0 && lit.on && lit.light === '1' && lit.label === '1' && !lit.off && lit.button === 'Start', 'a name lights the lamp in the middle, and it joins the beat; before that it’s an outline');
    await p.type('.room [data-is=code]', 'A'); const one = await lamp();
    await p.run(() => { const i = document.querySelector('.room [data-is=name]'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); }); const none = await lamp();
    check(one.button === 'Join' && !one.off && !none.on && none.button === 'Join', 'one letter of a code, and the button says Join', one.button);
    await p.tap('.room .pill button'); await wait(80);
    check(/6 letters and numbers/.test(await p.text('.room .note')) && await p.run(() => location.pathname) === '/', 'half a code goes nowhere, and it says why', await p.text('.room .note'));
    await p.type('.room [data-is=code]', 'ZZZZ99');
    await p.until(() => /No room has this code/.test(document.querySelector('.room .note').textContent), 'the answer about the code');
    check(true, 'a code that no room has is told while it’s typed');

    // the sound: only after a tap, and on the beat that's seen
    check(await p.run(() => !window.__heard.length && !document.querySelector('audio, video')), 'nothing has made a sound by itself');
    await p.tap('#hear');
    await p.until(() => window.__heard.length === 1 && document.querySelector('#hear').getAttribute('aria-pressed') === 'true', 'the sound');
    await wait(900);
    const ear = await p.run(() => {
      const h = window.__heard[0], x = h.buffer.getChannelData(0), rate = h.buffer.sampleRate, loud = (a, b) => { let m = 0; for (let i = Math.round(a * rate); i < b * rate; i++) m = Math.max(m, Math.abs(x[i])); return m; }, s = h.ctx.getOutputTimestamp();
      const heardAt = performance.timeOrigin + s.performanceTime + (h.when - s.contextTime) * 1000, read = q => { const [m, r] = document.querySelector(q).textContent.split(':'); return Number(m) * 60000 + Number(r) * 1000; };
      return { inRound: (h.offset - h.first) * 1000, heardAt, round: h.round * 1000, before: loud(h.first - 0.012, h.first - 0.001), after: loud(h.first, h.first + 0.012), apart: Math.abs(read('#youClock') - read('#roomClock')), length: h.buffer.duration, first: h.first };
    });
    let off = (ear.heardAt % ROUND) - ear.inRound; if (off > ROUND / 2) off -= ROUND; if (off < -ROUND / 2) off += ROUND;
    check(Math.abs(ear.round - ROUND) < 0.5 && ear.after > 0.1 && ear.before < 0.02 && ear.length > ear.first + ear.round / 1000, 'the music begins with its kick, and goes round without a gap', `${ear.before.toFixed(3)} before, ${ear.after.toFixed(2)} after`);
    check(Math.abs(off) < 25 && ear.apart < 40, 'what’s heard lands on the beat that’s seen', `${off.toFixed(1)} ms; clocks ${ear.apart} ms apart`);
    await p.tap('#hear'); await wait(60);
    check(await p.run(() => document.querySelector('#hear').getAttribute('aria-pressed')) === 'false', 'a second tap stops it');
    await p.tap('#hear'); const from = Date.now();
    await p.until(() => document.querySelector('#hear').getAttribute('aria-pressed') === 'true', 'the sound again'); await wait(300);

    // the scenes: one viewport each, and the keys go through them
    const box = await p.run(() => [...document.querySelectorAll('.scene')].map(s => Math.round(s.getBoundingClientRect().height)));
    check(box.length === 5 && box.every(h => h === 900), 'every scene fills the window', box.join());
    await p.run(() => document.querySelector('.room [data-is=name]').focus());
    const way = [];
    for (let i = 0; i < 4; i++) { await p.key('Tab'); way.push(await p.run(() => { const e = document.activeElement; return e.dataset.is || e.id || e.textContent; })); }
    check(way.join() === 'code,Join,hear,late', 'the Tab key gets to everything, the speaker in the corner too', way.join());
    await to(p, 'room'); await p.run(() => document.activeElement.blur());
    const seen = [await scene(p)];
    for (let i = 0; i < 4; i++) { const was = seen.at(-1); await p.key('PageDown'); await p.until(`() => document.body.dataset.scene !== '${was}'`, 'the next scene'); await wait(500); seen.push(await scene(p)); }
    check(seen.join() === 'room,second,night,air,start', 'the keyboard goes from one scene to the next', seen.join());

    // a speaker that's late
    await to(p, 'second');
    check(await p.run(drawn) === '3 of 3', 'three phones with the same waveform');
    const lines = () => p.run(() => [...document.querySelectorAll('.second .phone')].map(f => [...f.querySelectorAll('.by')].filter(b => !b.hidden).map(b => b.textContent).join()));
    const together = await lines();
    await p.run(() => { const s = document.querySelector('#late'); s.value = 180; s.dispatchEvent(new Event('input', { bubbles: true })); });
    check(together.join('') === '' && (await lines()).join('|') === '|+180 ms|', 'a Bluetooth speaker that’s late: a number appears on that phone only', (await lines()).join('|'));
    check(await p.run(() => document.querySelector('#late').getAttribute('aria-valuetext')) === '180 milliseconds late', 'and somebody who can’t see it is told');

    await to(p, 'night'); await wait(300);
    check(await p.run(() => [...document.querySelectorAll('.second canvas')].every(c => getComputedStyle(c).visibility === 'hidden')), 'what’s in the other scenes is put away: a phone has less to do');
    check(await p.text('.night .label') === 'DANCE FLOOR' && await p.run(() => document.querySelector('.tv').dataset.show) === 'floor', 'the television starts with the dance floor', await p.text('.night .label'));
    await to(p, 'start'); await wait(400);
    check(await p.run(() => { const seen = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().bottom > 0 && e.getBoundingClientRect().top < innerHeight; return [...document.querySelectorAll('form')].filter(seen).length === 1 && !seen(document.querySelector('.corner')) && seen(document.querySelector('.wordmark')); }), 'at the end there’s only the name, once more');
    await wait(Math.max(0, 12900 - (Date.now() - from)));
    check(await p.run(() => document.querySelector('#hear').getAttribute('aria-pressed')) === 'false', 'the sound ends by itself after twelve seconds');
  });

  await section('From the homepage into a room', async () => {
    const { host, code: c } = await room([]), art = await host.run(() => window.__jam.S.room.queue?.[0]?.art || window.__jam.plan()?.item?.art || '');
    // Join, with a name
    const kabir = await join('', { url: `${BASE}/`, phone: true });
    await kabir.type('.room [data-is=code]', `${BASE}/r/${c}`); // a whole link does as well
    await kabir.until(() => /: /.test(document.querySelector('.room .note').textContent), 'what plays there');
    check(await kabir.run(() => document.querySelector('.room [data-is=code]').value) === c && /Slow|Marigold|Neon|Long|Paper|Chai|Night|Monsoon|Asha/.test(await kabir.text('.room .note')), 'the code of a room says which room it is, and what plays there', await kabir.text('.room .note'));
    if (art) { await wait(500); check(await kabir.run(() => !!document.documentElement.style.getPropertyValue('--live')), 'and the page takes the colour of that song', await kabir.run(() => document.documentElement.style.getPropertyValue('--live'))); }
    await kabir.type('.room [data-is=name]', 'Kabir');
    await kabir.tap('.room .pill button');
    await kabir.until(() => window.__jam?.S.roomCode, 'Kabir in the room');
    check(await code(kabir) === c && await kabir.run(() => window.__jam.S.myName) === 'Kabir' && !(await kabir.run(() => document.querySelector('#joinDialog').open)), 'name, code, Join: they’re in the room, and nobody asks again');
    await kabir.run(() => history.back()); await wait(700);
    check(await kabir.run(() => !document.querySelector('#scenes') && window.__jam?.S.roomCode) === c, '“back” leads from the room to the app’s own Home, never out to the homepage');
    // Join, without a name: the invitation asks for it
    const guest = await join('', { url: `${BASE}/`, phone: true });
    await guest.type('.room [data-is=code]', c.toLowerCase());
    await guest.tap('.room .pill button');
    await guest.until(() => document.querySelector('#joinDialog')?.open && window.__jam, 'the invitation');
    check(await guest.run(() => !window.__jam.S.roomCode), 'a code without a name: the invitation asks for it');
    // Start, on a slow line
    const mira = await join('', { url: `${BASE}/`, phone: true }), letIn = await mira.hold(/\/assets\/app\..*\.js$/);
    await mira.type('.room [data-is=name]', 'Mira');
    await mira.key('Enter');
    await mira.until(() => location.pathname === '/' && document.documentElement.classList.contains('early'), 'the app’s page'); await wait(1700);
    check(await mira.run(() => document.documentElement.classList.contains('going') && getComputedStyle(document.querySelector('.app')).visibility === 'hidden' && /Opening the room/.test(getComputedStyle(document.body, '::after').content)), 'on a slow line they don’t see another start page on the way: it says the room is opening');
    await letIn();
    await mira.until(() => window.__jam?.S.roomCode, 'a room of her own', 15000);
    check(await mira.run(() => window.__jam.S.myName === 'Mira' && location.search.includes(`room=${window.__jam.S.roomCode}`) && !document.documentElement.classList.contains('going') && !sessionStorage.getItem('jam:go')), 'a name and Start: they’re in a room of their own');
    // who's known
    await mira.run(() => { window.__jam.socket.emit('room:leave', {}); sessionStorage.clear(); });
    await mira.open(`${BASE}/`);
    await mira.until(() => window.__jam, 'the app');
    check(await mira.run(() => location.pathname === '/' && !document.querySelector('#scenes') && window.__jam.S.myName === 'Mira'), 'whoever has been here goes straight to the app the next time');
    await mira.open(`${BASE}/welcome`);
    check(await mira.run(() => !!document.querySelector('#scenes')), 'and can still look at the homepage, at /welcome');
    // from another app, or the installed one: that's for the app, not for somebody new
    for (const words of ['?source=app', '?app=80000', '?title=Song&text=https%3A%2F%2Fyoutu.be%2Fabc']) check(!/id="scenes"/.test(await (await fetch(`${BASE}/${words}`)).text()), `${words} is for the app`);
  });

  await section('The homepage, standing still', async () => {
    const p = await join('', { url: 'about:blank', phone: true });
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await p.open(`${BASE}/`); await wait(400);
    const state = () => p.run(() => ({ tubes: [...document.querySelectorAll('.room .who:not(.you) .tube')].map(t => getComputedStyle(t).transform).join(), line: getComputedStyle(document.querySelector('.clockline i')).transform, moving: document.getAnimations().length }));
    const a = await state(); await wait(700); const b = await state();
    check(JSON.stringify(a) === JSON.stringify(b) && /1\.035/.test(a.tubes) && !a.moving, 'for somebody who wants no movement, everything stands still on the strongest beat', a.tubes.slice(0, 40));
    const t = await p.text('#roomClock'); await wait(1200);
    check(await p.text('#roomClock') !== t, 'only the clocks go on, once a second');
    await to(p, 'second');
    check(await p.run(drawn) === '3 of 3', 'and the phones have their waveform');
  });
}

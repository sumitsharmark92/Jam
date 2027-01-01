// Drives a real Chrome through its DevTools protocol, with nothing faked: a tab behind another tab is
// truly hidden, timers are throttled as on a phone, and sound needs a real tap. (Test frameworks
// usually pretend every page is visible, which would make a locked-phone test meaningless.)
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { until, wait } from '../helpers.mjs';

const LAPTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
export const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const PATHS = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];

/** Opens an address and waits until the page is there. Whoever is known goes on by themselves from the homepage to the app
 *  (src/welcome/door.js): then that's the page that counts. */
async function go(page, url) {
  const loaded = new Promise(r => page.on('Page.loadEventFired', r));
  await page.send('Page.navigate', { url });
  await Promise.race([loaded, wait(8000)]); await wait(250);
  await page.until(() => document.readyState === 'complete' && document.documentElement.style.visibility !== 'hidden', 'the page', 8000).catch(() => {});
}

export async function startChrome({ port = 9333, userAgent = ANDROID, size = '430,900', headless = false, internet = false, args = [] } = {}) {
  const bin = PATHS.find(p => p && existsSync(p));
  if (!bin) throw new Error('Chrome not found. Set CHROME_PATH.');
  const dir = mkdtempSync(path.join(tmpdir(), 'jam-chrome-'));
  const child = spawn(bin, [
    `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, `--window-size=${size}`, `--user-agent=${userAgent}`, '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--autoplay-policy=document-user-activation-required', '--no-sandbox', '--disable-search-engine-choice-screen', '--disable-component-update', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(headless ? ['--headless=new'] : []), ...args, 'about:blank',
  ], { stdio: 'ignore' });
  process.on('exit', () => child.kill('SIGKILL')); // never leave a browser behind
  const http = `http://127.0.0.1:${port}`;
  await until(async () => { try { return (await fetch(`${http}/json/version`)).ok; } catch { return false; } }, { what: 'Chrome', timeout: 60000 });
  const browser = await connect((await (await fetch(`${http}/json/version`)).json()).webSocketDebuggerUrl);
  const fakeYouTube = readFileSync(new URL('./fake-youtube.js', import.meta.url), 'utf8');
  return {
    /** A different person: their own window, storage and (optionally) a phone-sized touch screen. `sheet`: an Android phone shows
     *  the sheet about its lock screen (features/lock), which comes by itself after twelve seconds of music; otherwise it has been read. */
    async person(url, { name = '', face = '', sheet = false, phone = false, agent = phone ? ANDROID : LAPTOP, width = phone ? 390 : 1440, height = phone ? 844 : 900, before = '', scale = 1 } = {}) {
      const { browserContextId } = await browser.send('Target.createBrowserContext');
      const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true, width, height });
      const page = await connect(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
      page.context = browserContextId;
      await page.send('Page.enable'); await page.send('Runtime.enable');
      // Everything outside this computer is off, apart from a stand-in for YouTube's player.
      let held = null;
      page.on('Fetch.requestPaused', ({ requestId, request }) => {
        if (held?.like.test(request.url)) held.waiting.push(requestId);
        else if (request.url.startsWith('https://www.youtube.com/iframe_api')) page.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/javascript' }], body: Buffer.from(fakeYouTube).toString('base64') }).catch(() => {});
        else if (request.url.startsWith('https://') && !internet) page.send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }).catch(() => {});
        else page.send('Fetch.continueRequest', { requestId }).catch(() => {});
      });
      const stop = (...more) => page.send('Fetch.enable', { patterns: [...(internet ? [] : [{ urlPattern: 'https://*' }]), ...more] });
      if (!internet) await stop();
      /** A slow line: what's called like this doesn't arrive before the function that comes back is called. */
      page.hold = async like => {
        held = { like, waiting: [] };
        await stop({ urlPattern: '*' });
        return async () => { const { waiting } = held; held = null; if (!waiting.length) throw new Error(`nothing asked for ${like}`); for (const requestId of waiting) await page.send('Fetch.continueRequest', { requestId }).catch(e => { if (!/InterceptionId/.test(e.message)) throw e; }); // (the page that asked for it may have moved on)
          await (internet ? page.send('Fetch.disable') : stop()); };
      };
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: phone });
      await page.send('Emulation.setUserAgentOverride', { userAgent: agent });
      if (phone) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
      const set = (k, v) => (v ? `localStorage.getItem('${k}') || localStorage.setItem('${k}', ${JSON.stringify(v)});` : '');
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { ${set('jam:name', name)} ${set('jam:face', face)} ${set('jam:lock', sheet ? '' : '1')} } catch {} ${before}` });
      page.open = u => go(page, u);
      page.allow = (origin, ...permissions) => browser.send('Browser.grantPermissions', { origin, permissions, browserContextId });
      page.quit = async () => { page.close(); await browser.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {}); };
      await page.open(url);
      return page;
    },
    async tab(url, { before = '' } = {}) {
      const t = await (await fetch(`${http}/json/new?about:blank`, { method: 'PUT' })).json();
      const page = await connect(t.webSocketDebuggerUrl);
      page.id = t.id;
      page.show = async () => { await fetch(`${http}/json/activate/${t.id}`); await wait(400); };
      await page.send('Page.enable'); await page.send('Runtime.enable');
      if (before) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: before });
      await page.show();
      await go(page, url);
      return page;
    },
    async stop() {
      const gone = new Promise(r => child.once('exit', r));
      child.kill(); await Promise.race([gone, wait(3000)]); await wait(200);
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Chrome is still tidying up. The system clears this folder. */ }
    },
  };
}

export async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0;
  const waiting = new Map(), listeners = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (!w) return; if (m.error) w.no(new Error(m.error.message)); else w.ok(m.result); } else listeners.filter(l => l[0] === m.method).forEach(l => l[1](m.params));
  };
  const page = {
    errors: [],
    send: (method, params = {}) => new Promise((ok, no) => {
      const id = ++n, late = setTimeout(() => { waiting.delete(id); no(new Error(`${page.name || 'The page'} hasn’t answered ${method} for 100 seconds`)); }, 100000);
      waiting.set(id, { ok: r => { clearTimeout(late); ok(r); }, no: e => { clearTimeout(late); no(e); } });
      ws.send(JSON.stringify({ id, method, params }));
    }),
    on: (method, fn) => listeners.push([method, fn]),
    /** Runs a function in the page and returns its value. */
    async run(fn, ...args) {
      const r = await page.send('Runtime.evaluate', { expression: `(${fn})(${args.map(a => JSON.stringify(a)).join(',')})`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    /** Waits until something is so: a function, or [a function, what it's given …]. A page that's just changing into another one can't
     *  answer: that's a "not yet". */
    until: (fn, what, timeout = 10000) => until(() => page.run(...[fn].flat()).catch(e => { if (/target navigated|context was destroyed|Cannot find context/.test(e.message)) return false; throw e; }), { what, timeout }),
    /** Chrome drops every touch and letter until it has painted the page for the first time. Nobody touches what they can't see yet, either. */
    painted: () => page.until(() => performance.getEntriesByName('first-contentful-paint').length > 0, 'the first picture of the page', 15000),
    /** A real tap: it counts as a person touching the page. */
    async tap(selector) {
      let before = null, under = '';
      await page.painted();
      const at = await until(async () => {
        const p = await page.run(async s => {
          await Promise.race([new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise(r => setTimeout(r, 200))]); // a busy computer draws late: look at two pictures, not twice at the same one
          const e = [...document.querySelectorAll(s)].find(x => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden' && !x.disabled && getComputedStyle(x).pointerEvents !== 'none');
          if (!e) return null;
          e.scrollIntoView({ block: 'nearest', inline: 'center' });
          const r = e.getBoundingClientRect();
          const x = r.x + r.width / 2, y = r.y + r.height / 2;
          if (!(r.width && x > 0 && y > 0 && x < innerWidth && y < innerHeight)) return null; // nobody can tap what hasn't slid in yet
          const top = document.elementFromPoint(x, y); // nor what lies under something else
          return e.contains(top) || top?.contains(e) || top?.closest('label')?.contains(e) ? { x, y } : { over: `${top?.tagName.toLowerCase()}${top?.id ? `#${top.id}` : ''}.${String(top?.className.baseVal ?? top?.className).replace(/ /g, '.')}` };
        }, selector);
        if (p?.over) { under = ` (under ${p.over})`; before = null; return null; }
        const still = p && before && Math.hypot(p.x - before.x, p.y - before.y) < 1; // wait for it to stop moving, as a person would
        before = p;
        return still ? p : null;
      }, { what: () => `something to tap at ${selector}${under}` });
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      await wait(120);
    },
    /** Opens a section of the room the way people do: its word first, and from there on the words over the open panel. */
    async tab(name) {
      const closed = await page.run(() => document.body.dataset.view === 'room' && !document.body.classList.contains('sheet'));
      if (closed) {
        await page.tap({ chat: '#chatBtn', queue: '#queueBtn', people: '#peopleBtn', play: '#roomMenuBtn' }[name]);
        await page.until(() => document.body.classList.contains('sheet'), 'the panel');
      }
      if (!closed || await page.run(n => document.querySelector(`#tab-${n}`).getAttribute('aria-selected') !== 'true', name)) await page.tap(`#tab-${name}`);
    },
    /** Opens "More" and presses what's called `label` there. */
    async more(label) {
      await page.tab('play');
      if (await page.run(() => document.querySelector('#gameSetup').offsetParent !== null)) await page.tap('#gameBack');
      const way = await page.run(t => {
        const all = [...document.querySelectorAll('#moreBox button')], b = all.find(x => (x.querySelector('b') || x).textContent.trim() === t);
        all.forEach(x => x.removeAttribute('data-wanted')); b?.setAttribute('data-wanted', '');
        return b ? '' : all.map(x => (x.querySelector('b') || x).textContent.trim()).join(', ');
      }, label);
      if (way) throw new Error(`"${label}" isn’t under More. There is: ${way}`);
      await page.tap('#moreBox [data-wanted]');
    },
    /** The first screen: 'Start', 'Plan a party' beside it, or 'No internet' two scenes further down. */
    async start(label) {
      await page.run(() => document.body.dataset.view !== 'home' && window.__jam.go('home'));
      await page.tap({ Start: '#startBtn', 'Plan a party': '#frontPlan', 'No internet': '#frontOffline' }[label]);
    },
    /** Throws a reaction, from the tray above the keys. */
    async react(emoji) {
      if (await page.run(() => document.querySelector('#reacts').hidden)) await page.tap('#reactBtn');
      await page.tap(`#reacts [data-e="${emoji}"]`);
    },
    async type(selector, text) {
      await page.painted();
      await page.run(s => { const e = document.querySelector(s); e.focus(); e.select?.(); }, selector);
      await page.send('Input.insertText', { text });
      await wait(60);
    },
    async key(key, code = key) { await page.painted(); for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: { Tab: 9, Enter: 13, Escape: 27, ' ': 32 }[key] || key.toUpperCase().charCodeAt(0), ...(type === 'keyDown' && key === 'Enter' ? { text: '\r' } : {}) }); await wait(80); },
    async drag(selector, dy, { steps = 8 } = {}) {
      const r = await page.run(s => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + Math.min(b.height / 2, 14) }; }, selector);
      const m = (type, y, buttons) => page.send('Input.dispatchMouseEvent', { type, x: r.x, y, button: 'left', buttons, clickCount: 1 });
      await m('mousePressed', r.y, 1);
      for (let i = 1; i <= steps; i++) { await m('mouseMoved', r.y + (dy * i) / steps, 1); await wait(16); }
      await m('mouseReleased', r.y + dy, 0);
      await wait(450);
    },
    text: s => page.run(q => document.querySelector(q)?.innerText?.trim() ?? null, s),
    /** What the page looks like. Chrome never answers for a window that's behind another one, so this doesn't wait forever. */
    async picture(options = { format: 'png' }) {
      const got = await Promise.race([page.send('Page.captureScreenshot', options), wait(10000)]);
      if (!got) throw new Error('No picture: is this window behind another one?');
      return got.data;
    },
    async shot(file) { const data = await page.picture(), { writeFileSync } = await import('node:fs'); writeFileSync(file, Buffer.from(data, 'base64')); },
    close: () => ws.close(),
  };
  page.on('Runtime.exceptionThrown', p => page.errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  return page;
}

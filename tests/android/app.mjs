// The Android app on a phone (a virtual one on GitHub, see .github/workflows/android.yml), with friends in real Chrome windows on
// this computer. Needs one running phone that adb can see, and the build for tests (android/README.md).
//   xvfb-run -a node tests/android/app.mjs path/to/app-trial.apk [folder for pictures] [word: only parts with it]
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { connect as dial, createServer as plainServer } from 'node:net';
import { tmpdir } from 'node:os';
import { createServer } from 'node:tls';
import { connect, startChrome } from '../browser/chrome.mjs';
import { startFakeMusic } from '../fake-music.mjs';
import { startServer, until, wait } from '../helpers.mjs';
import { adb, crashes, look, notice, picture, sayYes, sees, shell, tap, tapAt } from './phone.mjs';

const [apk, out = '/tmp/phone', only = ''] = process.argv.slice(2), APP = 'me.sumitlabs.humtaal', BASE = 'http://localhost:4400', SAFE = 'https://localhost:4443', J = fn => fn;
mkdirSync(out, { recursive: true });
let passed = 0, failed = 0, shots = 0;
const check = (ok, label, note = '') => { if (ok) passed++; else failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${note !== '' && note != null ? ` (${note})` : ''}`); return ok; };
async function shot(name) {
  const file = `${out}/${String(++shots).padStart(2, '0')}-${name}.png`;
  try { await picture(file); await inLog(name, file); } catch (e) { console.log(`     no picture of ${name}: ${e.message}`); }
}
/** Small copies of the pictures in the log, for reading a run without downloading it. A page makes them small. */
let painter = null;
const PLAIN = `${BASE}/privacy`; // (a page on which nothing moves)
/** The colour of one point of the phone's screen, as [red, green, blue]. x and y go from 0 to 1. */
async function colourAt(x, y) {
  painter ||= await chrome.person(PLAIN);
  return painter.run(J(async (src, px, py) => {
    const i = new Image(); i.src = src; await i.decode();
    const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d');
    c.drawImage(i, 0, 0);
    return [...c.getImageData(Math.round(px * i.width), Math.round(py * i.height), 1, 1).data].slice(0, 3);
  }), `data:image/png;base64,${(await adb('exec-out', 'screencap', '-p')).toString('base64')}`, x, y);
}
async function inLog(name, file) {
  if (!process.env.PICTURES_IN_LOG) return;
  painter ||= await chrome.person(PLAIN);
  const data = await painter.run(J(async src => {
    const i = new Image(); i.src = src; await i.decode();
    const much = Math.min(1, 460 / i.width), c = Object.assign(document.createElement('canvas'), { width: i.width * much, height: i.height * much });
    c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.6).split(',')[1];
  }), `data:image/png;base64,${readFileSync(file, 'base64')}`);
  for (let i = 0; i < data.length; i += 4000) console.log(`PICTURE ${name} ${i / 4000} ${data.slice(i, i + 4000)}`);
}

const api = Number(await shell('getprop ro.build.version.sdk')), model = `Android ${(await shell('getprop ro.build.version.release')).trim()}`;
console.log(`${model} (API ${api})`);
const wifi = await until(async () => /ni\{[^}]{0,20}WIFI[^}]{0,90}\bCONNECTED\b/.test(await shell('dumpsys connectivity')), { what: 'Wi-Fi', timeout: 45000 }).then(() => true, () => false); // it comes a little later than the rest
/** Waits until everything goes over the Wi-Fi, three looks in a row. Connected isn't yet in use: a phone that has just started uses nothing at all or mobile data for some seconds more, and may fall back to it. */
const useWifi = () => until(async () => {
  for (let i = 0; i < 3; i++) {
    if (i) await wait(700);
    const d = await shell('dumpsys connectivity'), id = /Active default network: (\w+)/.exec(d)?.[1]; // (a number, or "none")
    if (id && !new RegExp(`network\\{${id}\\}[^\\n]{0,300}?ni\\{[^}]{0,20}WIFI`).test(d)) return false;
  }
  return true;
}, { what: 'the phone using its Wi-Fi', timeout: 45000 }).catch(e => console.log(`  --   ${e.message}`));
if (wifi) await useWifi();
const switches = wifi && api > 27; // (before that, a test isn't allowed to switch it off)
const music = await startFakeMusic(4403), server = await startServer(4400, { JAM_FAKE_MUSIC: music.url, JAM_DROP_MS: '3000' });
// The same server behind an encrypted door, as online, because invite links have to be https. Chrome is told to accept its certificate.
const keys = mkdtempSync(`${tmpdir()}/door-`);
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', `${keys}/key.pem`, '-out', `${keys}/cert.pem`], { stdio: 'ignore' });
const cert = readFileSync(`${keys}/cert.pem`), print = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
const through = (s, port) => { const in_ = dial(port, '127.0.0.1'); for (const [a, b] of [[s, in_], [in_, s]]) { a.on('error', () => b.destroy()); a.pipe(b); } };
const door = (from, to) => createServer({ key: readFileSync(`${keys}/key.pem`), cert }, s => through(s, to)).listen(from), doors = [door(4443, 4400), door(4404, 4403)];
// Older versions of Chrome fetch music encrypted when the page is, whatever its address says. So here it can be had both ways.
doors.push(plainServer(s => s.once('data', first => { s.pause(); s.unshift(first); through(s, first[0] === 22 ? 4404 : 4403); })).on('connection', s => s.on('error', () => {})).listen(4405));
for (const [phone, here] of [[4400, 4400], [4403, 4405], [4443, 4443]]) await adb('reverse', `tcp:${phone}`, `tcp:${here}`); // the phone finds this computer under its own "localhost"
await adb('install', '-r', '-t', apk);
await shell('settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0; svc power stayon true; input keyevent 82');
await adb('logcat', '-c').catch(() => {});
const chrome = await startChrome({ port: 9366, args: ['--disable-backgrounding-occluded-windows', '--disable-features=WebRtcHideLocalIpsWithMdns'] }); // (a virtual phone can't look up the names Chrome gives to addresses)

/** What a friend's window shows of the shared screen: its size, the colour in the middle, and which tone it plays. */
const watching = p => p.run(J(async () => {
  const v = document.querySelector('.screen video');
  if (!v?.videoWidth) return { on: false };
  const c = Object.assign(document.createElement('canvas'), { width: 9, height: 9 }).getContext('2d', { willReadFrequently: true });
  c.drawImage(v, v.videoWidth / 2 - 20, v.videoHeight / 2 - 20, 40, 40, 0, 0, 9, 9);
  const [r, g, b] = c.getImageData(4, 4, 1, 1).data;
  return { on: true, w: v.videoWidth, h: v.videoHeight, colour: r > 150 && g < 110 && b < 110 ? 'red' : g > 110 && r < 110 && b < 130 ? 'green' : b > 150 && r < 110 ? 'blue' : `${r},${g},${b}`, sound: v.srcObject.getAudioTracks().length };
}));
/** What a friend hears on the left and on the right: [{ hz, db }, { hz, db }]. */
const tones = p => p.run(J(async () => {
  const v = document.querySelector('.screen video'), x = window.__ear ||= new AudioContext({ sampleRate: 48000 }), split = x.createChannelSplitter(2);
  await x.resume();
  x.createMediaStreamSource(new MediaStream(v.srcObject.getAudioTracks())).connect(split);
  const ears = [0, 1].map(side => { const a = x.createAnalyser(); a.fftSize = 16384; a.smoothingTimeConstant = 0; split.connect(a, side); return a; });
  await new Promise(r => setTimeout(r, 1200));
  return ears.map(a => {
    const bins = new Float32Array(a.frequencyBinCount);
    a.getFloatFrequencyData(bins);
    const top = bins.indexOf(Math.max(...bins));
    return { hz: Math.round((top * x.sampleRate) / a.fftSize), db: Math.round(bins[top]) };
  });
}));
const silent = ([l, r]) => [l, r].every(x => (x.db ?? -999) < -60); // (no number at all: perfect silence)
const near = ([l, r], hz) => Math.abs(l.hz - hz) < 12 && Math.abs(r.hz - hz * 1.5) < 12 && l.db > -60;
/** How a film arrives: how many different pictures a second, and the longest time that it stood still. (Each has its number on it.) */
const moves = (p, ms) => p.run(J(async ms => {
  const v = document.querySelector('.screen video'), c = Object.assign(document.createElement('canvas'), { width: 8, height: 1 }).getContext('2d', { willReadFrequently: true }), new_ = [], began = performance.now();
  let was = -1;
  const read = () => {
    for (let i = 0; i < 8; i++) c.drawImage(v, ((i + 0.5) / 8) * v.videoWidth - 8, v.videoHeight / 2 - 8, 16, 16, i, 0, 1, 1);
    const d = c.getImageData(0, 0, 8, 1).data;
    let number = 0;
    for (let i = 0; i < 8; i++) if (d[i * 4] > 128) number |= 1 << i;
    if (number !== was) { was = number; new_.push(performance.now()); }
    v.requestVideoFrameCallback(read);
  };
  v.requestVideoFrameCallback(read);
  await new Promise(r => setTimeout(r, ms));
  const at = [began, ...new_.filter(t => t < began + ms), began + ms];
  return { second: Math.round((at.length - 2) / ms * 10000) / 10, still: Math.round(Math.max(...at.slice(1).map((t, i) => t - at[i]))) };
}), ms);
const stage = (colour, hz = 0, chip = '') => shell(`am start -n ${APP}/.StageActivity --es colour '${colour}' --ei tone ${hz} ${chip && `--es chip ${chip}`}`);
/** Keeps a friend's connections at hand, to see what comes through them. */
const listenIn = `{ const Real = RTCPeerConnection; window.__lines = []; window.RTCPeerConnection = class extends Real { constructor(...a) { super(...a); window.__lines.push(this); } }; }`;
const arrives = p => p.run(J(async () => { const all = [...(await window.__lines.at(-1).getStats()).values()], v = all.find(s => s.type === 'inbound-rtp' && s.kind === 'video'); return { how: all.find(s => s.id === v?.codecId)?.mimeType, frames: v?.framesDecoded, lost: v?.framesDropped }; }));
const [RED, GREEN, BLUE] = ['#E02020', '#18A038', '#2030E0'];
/** Turns the phone. Each version of Android listens to something else. */
async function turn(lying) {
  const to = lying ? 1 : 0;
  await shell(`settings put system accelerometer_rotation 0; settings put system user_rotation ${to}; cmd window user-rotation lock ${to} >/dev/null 2>&1; cmd window set-user-rotation lock ${to} >/dev/null 2>&1; true`);
  await until(async () => { const png = await adb('exec-out', 'screencap', '-p'); return (png.readUInt32BE(16) > png.readUInt32BE(20)) === lying; }, { what: `the phone lying ${lying ? 'on its side' : 'upright'}`, timeout: 15000 });
}
const shows = (p, colour, timeout = 15000) => until(async () => (await watching(p)).colour === colour, { what: `${p.name} seeing ${colour}`, timeout });
const openTicket = t => shell(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'humtaal://screen?ticket=${encodeURIComponent(t)}'`);
/** A tap on the app's icon: opens it, or brings it back as it was. */
const icon = () => shell(`am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n ${APP}/.HomeActivity`);
const sharingNow = async () => /ScreenService[\s\S]*isForeground=true/.test(await shell(`dumpsys activity services ${APP}/.ScreenService`));
/** What our app and the parts it uses said last. */
const lately = async () => (await adb('logcat', '-d', '-v', 'time').catch(() => '')).split('\n').filter(l => /\/(OneMeet|org\.webrtc\.Logging|TWALauncherActivity|chromium) *\(/.test(l) && !/NetworkMonitor|GlShader|AudioRecordExternal/.test(l)).slice(-40).map(l => `     ${l.slice(0, 220)}`).join('\n');
/** What Android itself said lately about capturing the screen, the lock, and our app coming and going. */
const system = async () => (await adb('logcat', '-b', 'main,system,events', '-d', '-v', 'time').catch(() => '')).split('\n').filter(l => /MediaProjection|ContentRecord|media_projection|keyguard_(?:show|done|locked)|setKeyguardShowing|ANR|(?:Killing|Force stopping|am_kill|am_proc_died|am_crash|am_anr|Scheduling restart|wm_set_keyguard).*/i.test(l) && !/ScreenCapturerAndroid: Setting/.test(l)).slice(-45).map(l => `     ${l.slice(0, 260)}`).join('\n');
/** When Android says that the app isn't responding: since when, what it was waiting for, how busy the phone was, and where the app's main thread stood. */
const stuck = async () => {
  const why = (await shell('dumpsys activity lastanr').catch(() => '')).split('\n').filter(l => /^\s*(ANR time|ANR in|Reason|Load|CPU usage|\s*\d+(\.\d+)?% )/.test(l)).slice(0, 14);
  if (!why.some(l => l.includes(APP))) return '';
  const main = /^"main" prio[\s\S]*?(?=\n\n)/m.exec((await shell('dumpsys dropbox --print data_app_anr').catch(() => '')).split(/^=+$/m).filter(x => x.includes(APP)).at(-1) || '')?.[0] || '';
  return [...why, ...main.split('\n').slice(0, 36)].map(l => `     ${l.trim().slice(0, 220)}`).join('\n');
};
/** Mistakes that the app noticed itself and went on from. */
const mistakes = async () => (await adb('logcat', '-d', '-v', 'raw', 'OneMeet:W', '*:S').catch(() => '')).split('\n').filter(l => l.trim() && !l.startsWith('---------') && !/the processor takes over/.test(l)).slice(0, 12).map(l => `     ${l.slice(0, 220)}`).join('\n');

async function part(name, fn) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) return;
  console.log(`\n${name}`);
  await shell(`am force-stop ${APP}; cmd statusbar collapse; input keyevent HOME`).catch(() => {});
  await turn(false).catch(() => {});
  try { await fn(); } catch (e) {
    failed++;
    console.log(`  FAIL ${name}: ${e.stack.split('\n').slice(0, 3).join(' | ')}`);
    await shot(`FAIL-${name.replace(/\W+/g, '-').slice(0, 40)}`);
    console.log(`     on the phone: ${(await look()).map(n => n.text).filter(Boolean).join(' | ').slice(0, 900)}`);
    console.log(`     its log:\n${await lately()}`);
    console.log(`     Android’s:\n${await system()}`);
    const still = await stuck();
    if (still) console.log(`     Android waited for it:\n${still}`);
  }
  const bad = (await crashes()).filter(c => c.includes(APP)).join('\n').split('\n').slice(0, 45).map(l => l && `     ${l.slice(0, 220)}`).join('\n'); // (others on a virtual phone crash, too)
  if (bad) { failed++; console.log(`  FAIL something on the phone crashed:\n${bad}`); }
  const noticed = await mistakes();
  check(!noticed, 'the app noticed no mistakes of its own', noticed && `\n${noticed}\n     `);
  await adb('logcat', '-b', 'all', '-c').catch(() => {});
}
const inRoom = async (name, code) => { const p = await chrome.person(code ? `${BASE}/?room=${code}` : `${BASE}/jam`, { name, before: listenIn }); p.name = name; await p.tap(code ? '#joinGo' : '#startBtn'); await p.until(J(() => window.__jam.S.roomCode), `${name} in the room`); return p; };

await part('Sharing the whole screen', async () => {
  const asha = await inRoom('Asha'), code = await asha.run(J(() => window.__jam.S.roomCode)), bilal = await inRoom('Bilal', code);
  await asha.run(J(() => window.__jam.socket.emitWithAck('room:settings', { name: 'Film night' })));
  const ticket = await asha.run(J(async () => { const r = await window.__jam.socket.emitWithAck('screen:ticket'); sessionStorage.setItem('jam:screen', r.id); return r.ticket; })); // (what Share does; her own page needn't watch)
  if (wifi) await useWifi();
  await openTicket(ticket);
  await sees(/^Share your screen with “Film night”\?$/, 'which room will see it');
  await sees(/^You’re there as Asha, with 1 other person\.$/, 'whose ticket it is, and how many people are there');
  if (wifi) check(!(await look()).some(n => /mobile data/.test(n.text)), 'on Wi-Fi there’s nothing to say about mobile data');
  await shot('the-question');
  check(!(await watching(bilal)).on, 'the app says which room will see the screen, and nothing is shown yet');
  await tap(/^Share my screen$/);
  await wait(1200); await shot('android-asks');
  const said = await sayYes(sharingNow);
  await bilal.until(J(() => document.querySelector('.screen video')?.videoWidth > 0), 'the phone’s screen', 30000);
  check(true, 'after Android’s own question, friends see the phone', said.join(', '));
  await stage(RED, 880);
  await shows(bilal, 'red');
  const { w, h, sound } = await watching(bilal);
  check(h > w && Math.min(w, h) >= 320, 'the whole screen, upright', `${w} x ${h}`);
  await bilal.shot(`${out}/friend-sees.png`); await inLog('friend-sees', `${out}/friend-sees.png`);
  const t0 = Date.now(); await stage(GREEN); await shows(bilal, 'green');
  check(true, 'live, in other apps too', `another colour after ${Date.now() - t0} ms, starting it included`);
  if (api >= 29) {
    const heard = await until(async () => { const x = await tones(bilal); return near(x, 880) && x; }, { what: 'the phone’s sound', timeout: 12000 }).catch(() => tones(bilal));
    check(sound === 1 && near(heard, 880), 'with the phone’s own sound, in stereo', `left ${heard[0].hz} Hz at ${heard[0].db} dB, right ${heard[1].hz} Hz at ${heard[1].db} dB. Played: 880 and 1320`);
  } else check(sound === 0, 'without sound: Android can’t before version 10');

  // Somebody comes in while nothing moves on the phone.
  const kabir = await inRoom('Kabir', code), t1 = Date.now();
  await shows(kabir, 'green', 12000);
  check(true, 'whoever comes later sees it too, even when nothing moves', `${Date.now() - t1} ms`);
  await turn(true);
  await until(async () => { const x = await watching(bilal); return x.w > x.h; }, { what: 'the picture turning with the phone', timeout: 15000 });
  const lying = await watching(bilal);
  await stage(BLUE); await shows(bilal, 'blue'); await shows(kabir, 'blue');
  check(true, 'turn the phone, and the picture turns', `${lying.w} x ${lying.h}`);
  await turn(false);
  await until(async () => { const x = await watching(bilal); return x.h > x.w; }, { what: 'the picture turning back', timeout: 15000 });

  // A change of network: Wi-Fi goes away, mobile data takes over.
  if (switches) {
    await shell('svc wifi disable');
    const t2 = Date.now(); await wait(1500); await stage(RED); await shows(bilal, 'red', 40000); await shows(kabir, 'red', 20000);
    check(true, 'Wi-Fi goes away and mobile data takes over: it goes on by itself', `${((Date.now() - t2) / 1000).toFixed(1)} s`);
    await shell('svc wifi enable'); await wait(6000);
    await stage(GREEN); await shows(bilal, 'green', 40000);
    check(true, 'and back again');
  } else console.log('  --   here a test can’t switch the Wi-Fi off');
  await kabir.quit();

  const use = /TOTAL\s+(\d+)/.exec(await shell(`dumpsys meminfo ${APP}`))?.[1];
  const stop = await notice(/^“Film night” sees your screen$/, /^Stop sharing$/i);
  await sees(/^1 person is watching$/, 'how many are watching', 15000);
  await shot('the-notice');
  await tapAt(stop.x, stop.y);
  await bilal.until(J(() => !document.querySelector('.screen')), 'the end', 15000);
  await until(async () => !await sharingNow(), { what: 'the app stopping', timeout: 10000 });
  await shell('cmd statusbar collapse');
  check(true, 'the notice says who watches, and its button ends it for everyone', `the app used ${Math.round(use / 1024)} MB`);
  await shell(`am force-stop ${APP}`);

  // The same ticket once more, this time on mobile data. And one that means nothing.
  if (switches) {
    await shell('svc wifi disable'); await wait(4000);
    await openTicket(ticket);
    await sees(/^Share your screen with “Film night”\?$/);
    check((await look()).some(n => /^You’re on mobile data\./.test(n.text)), 'on mobile data it says how much this can use');
    await shot('on-mobile-data');
    await tap(/^Not now$/);
    await shell('svc wifi enable'); await wait(4000);
  }
  await openTicket('eyJpZCI6InNjcmVlbi0xMjM0NTY3ODkwIn0.abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
  await sees(/took too long/, 'why not');
  await shot('an-old-link');
  check(!(await look()).some(n => /Share my screen/.test(n.text)), 'a link that isn’t from the live server leads nowhere');
  await tap(/^Back to the room$/);
  for (const p of [asha, bilal]) await p.quit();
});

await part('Locking the phone, and a room full of friends', async () => {
  const asha = await inRoom('Asha'), code = await asha.run(J(() => window.__jam.S.roomCode)), bilal = await inRoom('Bilal', code);
  await openTicket(await asha.run(J(async () => { const r = await window.__jam.socket.emitWithAck('screen:ticket'); sessionStorage.setItem('jam:screen', r.id); return r.ticket; })));
  await tap(/^Share my screen$/);
  await sayYes(sharingNow);
  await stage(GREEN); await shows(bilal, 'green', 30000);
  // The page with the question once more, and away from it to another app. Android throws such a page away then.
  await adb('logcat', '-c');
  await openTicket('nothing'); await sees(/^Back to the room$/);
  await shell('input keyevent HOME'); await wait(1500);
  await shell('am start -a android.settings.SETTINGS'); await wait(4000);
  const away = /put away: ScreenActivity/.test(await adb('logcat', '-d', '-v', 'raw', 'OneMeet:I', '*:S'));
  await stage(BLUE); await shows(bilal, 'blue', 20000);
  check(await sharingNow(), 'sharing goes on when Android tidies up the page with the question', away ? 'it did so just now' : 'this time it kept it');
  await stage(GREEN); await shows(bilal, 'green', 20000);
  const more = [];
  for (const name of ['Kabir', 'Zoya', 'Meera', 'Dev']) more.push(await inRoom(name, code));
  for (const p of more) await shows(p, 'green', 25000);
  const size = async () => { const x = await watching(bilal); return Math.min(x.w, x.h); };
  await until(async () => await size() < 600, { what: 'a smaller picture for each', timeout: 20000 });
  check(true, 'five friends watch at once, and each gets a smaller picture, so the phone keeps up', `${await size()} instead of 720`);
  for (const p of more) await p.quit();
  await until(async () => await size() > 700, { what: 'the full picture', timeout: 30000 });
  check(true, 'when they leave, whoever stays gets the full picture again');

  await shell('input keyevent SLEEP'); await wait(5000);
  const goesOn = await sharingNow();
  await shell('input keyevent WAKEUP'); await wait(700); await shell('input keyevent MENU; wm dismiss-keyguard').catch(() => {}); await wait(800);
  if (goesOn) {
    await stage(BLUE); await shows(bilal, 'blue', 25000);
    check(true, 'the phone was locked for a moment: once it’s open again, the picture goes on');
  } else {
    await bilal.until(J(() => !document.querySelector('.screen')), 'the end', 10000);
    check(true, 'this Android ends sharing when the phone is locked, and friends see that at once');
  }
  for (const p of [asha, bilal]) await p.quit();
});

await part('Packed by a video chip, as on a real phone', async () => {
  await stage('#000000', 0, 'works'); // (Android's own H.264 plays the chip)
  const asha = await inRoom('Asha'), code = await asha.run(J(() => window.__jam.S.roomCode)), bilal = await inRoom('Bilal', code);
  await openTicket(await asha.run(J(async () => { const r = await window.__jam.socket.emitWithAck('screen:ticket'); sessionStorage.setItem('jam:screen', r.id); return r.ticket; })));
  await tap(/^Share my screen$/);
  await sayYes(sharingNow);
  await stage(RED); await shows(bilal, 'red', 30000);
  const { how } = await arrives(bilal), full = await watching(bilal);
  check(how === 'video/H264' && Math.min(full.w, full.h) >= 700, 'friends get H.264, in the right colours', `${how}, ${full.w} x ${full.h}`);
  await turn(true);
  await until(async () => { const x = await watching(bilal); return x.w > x.h; }, { what: 'the picture turning with the phone', timeout: 15000 });
  await stage(BLUE); await shows(bilal, 'blue');
  await turn(false);
  await until(async () => { const x = await watching(bilal); return x.h > x.w; }, { what: 'the picture turning back', timeout: 15000 });
  check(true, 'it turns with the phone');
  const t0 = Date.now(), kabir = await inRoom('Kabir', code);
  await shows(kabir, 'blue', 15000);
  check(true, 'whoever comes later sees it, even when nothing moves', `${Date.now() - t0} ms, coming in included`);
  const more = [kabir];
  for (const name of ['Zoya', 'Meera', 'Dev']) more.push(await inRoom(name, code));
  await stage(GREEN);
  for (const p of [bilal, ...more]) await shows(p, 'green', 30000);
  const ways = await Promise.all([bilal, ...more].map(async p => (await arrives(p)).how));
  check(true, 'five friends at once', [...new Set(ways)].join(', '));
  for (const p of [asha, bilal, ...more]) await p.quit();
});

for (const [how, chip] of [['packed by the processor', ''], ['packed by a chip', 'works']]) await part(`A film, ${how}`, async () => {
  await stage('#000000', 0, chip);
  const asha = await inRoom('Asha'), code = await asha.run(J(() => window.__jam.S.roomCode)), bilal = await inRoom('Bilal', code);
  await openTicket(await asha.run(J(async () => { const r = await window.__jam.socket.emitWithAck('screen:ticket'); sessionStorage.setItem('jam:screen', r.id); return r.ticket; })));
  await tap(/^Share my screen$/);
  await sayYes(sharingNow);
  await stage(RED); await shows(bilal, 'red', 30000);
  await shell(`am start -n ${APP}/.StageActivity --ez film true`); await wait(1500);
  const x = await moves(bilal, 12000), { how: codec } = await arrives(bilal);
  await shot('a-film'); await bilal.shot(`${out}/film.png`); await inLog('film', `${out}/film.png`);
  check(x.still < 3000 && x.second >= 1, 'it moves all the time', `${codec}: ${x.second} different pictures a second, and never still for more than ${x.still} ms`); // (a virtual phone draws and packs with the same few processors)
  for (const p of [asha, bilal]) await p.quit();
});

await part('Again and again', async () => {
  await stage('#000000', 0, 'works');
  await shell(`appops set ${APP} PROJECT_MEDIA allow`); // (so Android doesn't ask each time)
  const asha = await inRoom('Asha'), code = await asha.run(J(() => window.__jam.S.roomCode)), bilal = await inRoom('Bilal', code), took = [];
  for (let i = 0; i < 8; i++) {
    const [name, colour] = [['red', RED], ['green', GREEN], ['blue', BLUE]][i % 3];
    await openTicket(await asha.run(J(async () => { const r = await window.__jam.socket.emitWithAck('screen:ticket'); sessionStorage.setItem('jam:screen', r.id); return r.ticket; })));
    await tap(/^Share my screen$/);
    await sayYes(sharingNow);
    const t0 = Date.now();
    await stage(colour); await shows(bilal, name, 20000);
    took.push(Date.now() - t0);
    await asha.run(J(() => { window.__jam.socket.emit('screen:stop'); }));
    await until(async () => !await sharingNow(), { what: 'the app stopping', timeout: 10000 });
  }
  await shell(`appops set ${APP} PROJECT_MEDIA default`);
  const nudges = (await adb('logcat', '-d', '-v', 'raw', 'OneMeet:I', '*:S')).split('\n').filter(l => /a nudge/.test(l)).length;
  check(true, `it starts every time, ${took.length} times`, `the slowest took ${(Math.max(...took) / 1000).toFixed(1)} s${nudges ? `, and Android had to be nudged ${nudges} times` : ''}`);
  for (const p of [asha, bilal]) await p.quit();
});

await part('A video chip that delivers nothing', async () => {
  await stage('#000000', 0, 'broken');
  const asha = await inRoom('Asha'), code = await asha.run(J(() => window.__jam.S.roomCode)), bilal = await inRoom('Bilal', code);
  await openTicket(await asha.run(J(async () => { const r = await window.__jam.socket.emitWithAck('screen:ticket'); sessionStorage.setItem('jam:screen', r.id); return r.ticket; })));
  await tap(/^Share my screen$/);
  await sayYes(sharingNow);
  const t0 = Date.now();
  await stage(RED); await shows(bilal, 'red', 40000);
  const { how } = await arrives(bilal);
  check(how === 'video/VP8', 'the app notices, and the phone’s processor takes over', `${((Date.now() - t0) / 1000).toFixed(1)} s, ${how}`);
  await stage(GREEN); await shows(bilal, 'green');
  for (const p of [asha, bilal]) await p.quit();
});

/** The pages inside the app's own window: none or one. */
const windows = async () => {
  const pid = (await shell(`pidof ${APP}`).catch(() => '')).trim().split(' ')[0];
  if (!pid) return [];
  try { await adb('forward', 'tcp:9378', `localabstract:webview_devtools_remote_${pid}`); return (await (await fetch('http://127.0.0.1:9378/json', { signal: AbortSignal.timeout(4000) })).json()).filter(t => t.type === 'page' && t.webSocketDebuggerUrl); } catch { return []; }
};
const openWindow = async (video = '') => {
  if (video) await shell(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'humtaal://watch?${video}'`);
  const page = await until(async () => (await windows())[0], { what: 'the window', timeout: 30000 }).catch(async e => { await why(null); throw e; });
  const w = await connect(page.webSocketDebuggerUrl);
  w.name = 'the window';
  await w.send('Runtime.enable');
  await w.until(J(() => window.__yt && window.__yt.getPlayerState() === 1), 'the video in it', 30000);
  return w;
};
const inWindow = w => w.run(J(() => ({ id: window.__yt.id, state: window.__yt.getPlayerState(), at: window.__yt.getCurrentTime(), part: innerWidth / screen.width, shape: innerWidth / innerHeight, hidden: document.hidden })));
const isSmall = async w => { const x = await inWindow(w); return x.part < 0.75 && x.shape > 1.5 && x.state === 1 && !x.hidden && x; };
/** What Android did with the window, when it isn't as it should be. */
const why = async w => {
  console.log(await lately());
  if (w) console.log(`     the window: ${JSON.stringify(await Promise.race([inWindow(w).catch(e => e.message), wait(4000).then(() => 'doesn’t answer')]))}`);
  console.log((await adb('logcat', '-d', '-b', 'events', '-v', 'time', '-t', '600').catch(() => '')).split('\n').filter(l => /WatchActivity|StageActivity|HomeActivity/.test(l)).slice(-30).map(l => `     ${l.slice(6, 230)}`).join('\n'));
  console.log((await shell('dumpsys activity activities')).split('\n').filter(l => /WatchActivity|mode=pinned|state=|mVisible/i.test(l)).slice(0, 30).map(l => `     ${l.trim().slice(0, 220)}`).join('\n'));
};
const closed = what => until(async () => !(await windows()).length, { what, timeout: 15000 });
/** Can this phone show pages inside an app? The one with Android 8 comes without that. */
const pages = !/No WebView|Current WebView package[^\n]*null/i.test(await shell('dumpsys webviewupdate'));
await part('A video in a small window', async () => {
  if (!pages) {
    await shell("am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'humtaal://watch?v=FAKEVIDEO00&t=5'"); await wait(3000);
    return check(!(await look()).some(n => /has stopped|keeps stopping/.test(n.text)), 'a phone without Android’s own page viewer: the app says so, and doesn’t crash'); // (the crash log is looked at after every part)
  }
  let w = await openWindow('v=FAKEVIDEO00&t=5');
  let now = await inWindow(w);
  check(now.id === 'FAKEVIDEO00' && now.at > 5 && now.at < 25 && now.part > 0.95, 'the link opens this video at this second, as wide as the screen', `${now.at.toFixed(1)} s`);
  check((await w.run(J(() => document.querySelector('p').offsetTop))) > (await w.run(J(() => { const r = document.querySelector('#box').getBoundingClientRect(); return r.bottom; }))) - 1, 'what the window is for stands under it, and covers nothing');
  const painted = async (x, y) => { const [r, g, b] = await colourAt(x, y); return Math.abs(r - 34) < 12 && Math.abs(g - 34) < 12 && Math.abs(b - 51) < 14; }; // (the stand-in's colour)
  check(await until(() => painted(0.1, 0.5), { what: 'the picture', timeout: 20000 }).catch(() => false), 'and it’s really on the screen');
  await shot('a-video-in-its-window');
  await shell('input keyevent HOME');
  now = await until(() => isSmall(w), { what: 'the small window', timeout: 15000 });
  await stage(GREEN); await wait(1500);
  const later = await isSmall(w);
  check(later && later.at > now.at, 'the Home button makes it small, and it plays on over another app', later ? `${Math.round(later.part * 100)}% of the screen’s width, ${now.at.toFixed(1)} to ${later.at.toFixed(1)} s` : JSON.stringify(await inWindow(w)));
  const around = await colourAt(0.5, 0.35);
  check(around[1] > 110 && around[0] < 110, 'the other app is there behind it', around.join(', '));
  await shot('small-over-another-app');
  await shell('input keyevent SLEEP');
  const dark = await w.until(J(() => window.__yt.getPlayerState() === 2), 'the pause', 12000).then(() => true, () => false), asleep = await inWindow(w); await wait(3000);
  check(dark && (await inWindow(w)).at - asleep.at < 0.2, 'with the screen off it waits');
  await shell('input keyevent WAKEUP'); await wait(700); await shell('input keyevent MENU; wm dismiss-keyguard').catch(() => {});
  now = await until(() => isSmall(w), { what: 'the video going on', timeout: 15000 });
  check(now.at - asleep.at > 3, 'with the screen on again it goes on, further along', `${(now.at - asleep.at).toFixed(1)} s`);
  await shell("am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'humtaal://watch?v=FAKEVIDEO04&t=1'");
  await until(async () => { const all = await windows(); if (all.length !== 1) return false; w.close(); w = await openWindow(); return (await inWindow(w)).id === 'FAKEVIDEO04'; }, { what: 'the other video', timeout: 20000 });
  check(true, 'another video takes its place: there’s never a second window');
  await shell("am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'humtaal://watch?close=1'");
  await closed('the window going'); w.close();
  check(true, 'the room’s page can close it');
  await shell("am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'humtaal://watch?v=https://example.com'"); await wait(2500);
  check(!(await windows()).length, 'a link with anything else than a video opens nothing');
  w = await openWindow('v=FAKEVIDEO00&t=1');
  await w.run(J(() => window.__yt.set_(0))).catch(() => {});
  await closed('the end'); w.close();
  check(true, 'when the video is over, the window goes');
  w = await openWindow('v=FAKEVIDEO00&t=1');
  await shell('input keyevent BACK');
  await closed('Back'); w.close();
  check(true, 'and Back closes it');
});

await part('A quick swipe with the small window', async () => {
  if (!pages) return console.log('  --   this phone can’t show pages inside an app. Skipped');
  let quick = 0;
  for (let i = 0; i < 4; i++) { // straight into another app: it covers the window while that is still getting small
    const w = await openWindow('v=FAKEVIDEO00&t=1');
    await shell('input keyevent HOME'); await wait([0, 150, 400, 900][i]); await stage([RED, GREEN, BLUE, RED][i]);
    if (await until(() => Promise.race([isSmall(w), wait(3000)]), { what: 'the small window', timeout: 12000 }).catch(() => false)) quick++; else { await why(w); await shot(`not-small-${i}`); }
    await shell("am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'humtaal://watch?close=1'"); await closed('the window going'); w.close();
  }
  check(quick === 4, 'straight into another app: it comes along', `${quick} of 4 times`);
});

/** Whose page is in front on the phone. */
const front = async () => /ResumedActivity[:=]?\s*ActivityRecord\{\S+ \S+ ([\w.]+)\//.exec(await shell('dumpsys activity activities'))?.[1] || '';
/** And what lies under it, from the top, with the number of the pile each one is in. */
const pile = async () => [...(await shell('dumpsys activity activities')).matchAll(/Hist\s+#\d+: ActivityRecord\{\S+ \S+ ([\w./$]+)\}? (t\d+)/g)].slice(0, 8).map(m => `${m[1]} ${m[2]}`).join(' | ');
await part('Android’s battery page', async () => {
  const chrome_ = /package:com\.android\.chrome\b/.test(await shell('pm list packages'));
  await shell("am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'humtaal://battery'");
  if (chrome_) await until(async () => (await front()) === 'com.android.settings', { what: 'Android’s own page', timeout: 20000 }); else await wait(4000);
  await wait(1500); await shot('the-battery-page');
  const words = (await look()).map(n => n.text).filter(Boolean).join(' | ');
  check(chrome_ ? /Chrome/.test(words) : await front() !== APP, chrome_ ? 'the link opens Android’s own page about Chrome' : 'without Chrome there’s no page about it, and the app leaves nothing behind', words.slice(0, 160));
  if (!chrome_) return;
  await shell('input keyevent BACK');
  check(await until(async () => (await front()) !== 'com.android.settings', { what: 'the page going', timeout: 12000 }).catch(() => false), 'and Back closes it', await pile());
});

const browser = (await shell('dumpsys package com.android.chrome')).match(/versionName=(\d+)/)?.[1];
await part('The site inside the app', async () => {
  if (!browser || Number(browser) < 111) return console.log(`  --   this phone’s Chrome is ${browser || 'missing'}, too old for the site. Skipped`);
  // Chrome on a fresh phone wants to be introduced first, and the site of this test has no certificate.
  await shell(`echo "chrome --disable-fre --no-first-run --no-default-browser-check --ignore-certificate-errors-spki-list=${print} --disable-digital-asset-link-verification-for-url=${SAFE}" > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line; am set-debug-app --persistent com.android.chrome; am force-stop com.android.chrome; pm grant ${APP} android.permission.POST_NOTIFICATIONS`).catch(() => {});
  await icon(); await wait(900); await shot('opening');
  await adb('forward', 'tcp:9377', 'localabstract:chrome_devtools_remote');
  const tab = await until(async () => { try { return (await (await fetch('http://127.0.0.1:9377/json')).json()).find(t => t.type === 'page' && t.url.startsWith(SAFE)); } catch { return null; } }, { what: 'the site in the app', timeout: 60000 });
  const page = await connect(tab.webSocketDebuggerUrl);
  page.name = 'Priya';
  await page.send('Runtime.enable');
  await page.until(J(() => document.querySelector('#startBtn')?.offsetParent), 'Home', 30000);
  await wait(2500); await shot('the-app');
  const on = await look(), bar = on.find(n => /url_bar|location_bar/.test(n.id));
  check(!bar && await page.run(J(() => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches)), 'the site is there full screen, without an address bar', `Chrome ${browser}`);
  check(await page.run(J(() => document.referrer.startsWith('android-app://me.sumitlabs.humtaal'))), 'the page knows it’s inside the app');
  /** A finger on something in the page: the first thing that matches, or the one with these words. */
  let web = null; // where on the screen the page is
  const finger = async (selector, words = '') => {
    const spot = J((s, w) => { const e = [...document.querySelectorAll(s)].find(x => x.offsetParent !== null && (!w || x.textContent.trim() === w)); if (!e) return null; e.scrollIntoView({ block: 'nearest' });
      for (let p = e; p; p = p.parentElement) if (p.getAnimations().some(a => a.playState === 'running' && a.effect.getTiming().iterations !== Infinity)) return null; // still sliding in: half a row lower at first
      const r = e.getBoundingClientRect(); return [(r.x + r.width / 2) * devicePixelRatio, (r.y + r.height / 2) * devicePixelRatio]; });
    // When it never stands still, the page says what moves there.
    const unrest = J(s => { const e = document.querySelector(s), out = []; if (!e?.offsetParent) return `not on the page: ${document.body.className}`; for (let p = e; p; p = p.parentElement) for (const a of p.getAnimations()) out.push(`${p.tagName}#${p.id}.${p.className} ${a.transitionProperty || a.animationName || Object.keys(a.effect.getKeyframes()[0] || {})} ${a.playState}${a.pending ? ' waiting' : ''} ${Math.round(a.currentTime)}/${a.effect.getTiming().duration}`); return out.join(' | '); });
    const place = () => until(() => page.run(spot, selector, words), { what: `${words || selector} on the page, standing still`, timeout: 25000 }).catch(async e => { throw new Error(`${e.message}: ${(await page.run(unrest, selector)).slice(0, 700)}`); });
    await place(); await wait(1200); // something else may come and push it away
    web ||= (await look()).find(n => n.kind === 'android.webkit.WebView').box; // (once is enough: while music plays, some phones take a minute to say)
    const at = await place();
    await tapAt(web[0] + at[0], web[1] + at[1]);
  };
  check(await page.run(J(() => document.querySelector('#startBtn').disabled)), 'Start waits for a name');
  await page.run(J(() => { const i = document.querySelector('#nameInput'); i.value = 'Priya'; i.dispatchEvent(new Event('input', { bubbles: true })); }));
  await finger('#startBtn');
  await page.until(J(() => window.__jam.S.roomCode), 'a room', 20000);
  await wait(2000); await shot('a-new-room');
  // Her own light, in the colour that the page says it has: bone, as everybody's own is on their own phone. Just above her head,
  // where it's brightest. (A virtual phone may show a new page some seconds after the
  // page itself is ready, and one with another graphics chip once turned all colours blue.)
  const bar_ = await page.run(J(() => { const b = document.querySelector('#row .seat.me .tube').getBoundingClientRect(), c = getComputedStyle(document.querySelector('#row .seat.me')).getPropertyValue('--c'), x = document.createElement('canvas').getContext('2d');
    x.fillStyle = c; x.fillRect(0, 0, 1, 1); return { x: (b.x + b.width / 2) * devicePixelRatio, y: (b.bottom - b.width * 1.4) * devicePixelRatio, colour: [...x.getImageData(0, 0, 1, 1).data].slice(0, 3) }; }));
  const wide = (await shell('wm size')).match(/(\d+)x(\d+)/), order = c => [0, 1, 2].sort((a, b) => c[b] - c[a]).join('');
  let seen = [];
  const lit = async () => { seen = await colourAt((web[0] + bar_.x) / wide[1], (web[1] + bar_.y) / wide[2]); return Math.max(...seen) > 125 && order(seen) === order(bar_.colour); };
  // (Twelve seconds into the first song a sheet comes up and dims the room: on a slow phone that may be before the first look.)
  check(await until(lit, { what: 'the light', timeout: 20000 }).catch(() => false), 'she stands in her new room, in her own light', `${seen.join(', ')} on the screen, ${bar_.colour.join(', ')} in the page${await page.run(J(() => document.querySelector('#lockDialog').open)) ? ', under the sheet' : ''}`);
  await page.run(J(() => window.__jam.socket.emitWithAck('song:add', { tracks: [{ src: 'audius', ref: 'fake4' }, { src: 'audius', ref: 'fake9' }], mode: 'now' })));
  await page.until(J(() => !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.5), 'music on the phone', 20000);
  // Once, after the first song that plays with the phone locked: what keeps Android from stopping it. Its key opens the right page.
  await page.until(J(() => document.querySelector('#lockDialog').open), 'the sheet about the lock screen', 40000);
  await wait(800); await shot('the-battery-sheet');
  check(await page.run(J(() => !document.querySelector('#lockOpen').hidden && document.querySelector('#lockHow').textContent.startsWith('Chrome plays the music'))), 'once, the room says what keeps the music going with the phone locked');
  await finger('#lockOpen');
  await until(async () => (await front()) === 'com.android.settings', { what: 'Android’s own page', timeout: 20000 });
  await wait(1500); await shot('the-battery-page-from-the-room');
  const words = (await look()).map(n => n.text).filter(Boolean).join(' | ');
  check(/Chrome/.test(words), 'its key opens Android’s own page about Chrome', words.slice(0, 160));
  /** The room is in front again, and the music never stopped. */
  const inFront = async what => { const was = await pile(); return until(() => page.run(J(() => !document.hidden && !!window.__jam.S.roomCode && !document.querySelector('#lockDialog').open && !window.__jam.audio.paused)), { what, timeout: 20000 }).catch(async e => { throw new Error(`${e.message}. Before: ${was}. Now: ${await pile()}`); }); };
  await shell('input keyevent HOME'); await wait(1200); await icon();
  await inFront('the room, from the icon');
  check((await front()) !== 'com.android.settings', 'whoever goes to the home screen from there and taps the app’s icon is in the room, not on that page again');
  await finger('#roomMenuBtn'); await finger('#moreRows b', 'Listening options'); await finger('#lockHelp summary'); await finger('#lockHint'); await finger('#lockOpen');
  await until(async () => (await front()) === 'com.android.settings', { what: 'Android’s own page again', timeout: 20000 });
  await wait(1500); await shell('input keyevent BACK');
  await inFront('the room, with Back');
  check((await front()) !== 'com.android.settings', 'and Back leads to the room, where the music is still on');
  await page.run(J(() => { document.querySelectorAll('dialog[open]').forEach(d => d.close()); if (document.body.classList.contains('sheet')) history.back(); })); await wait(600);
  const kabir = await inRoom('Kabir', await page.run(J(() => window.__jam.S.roomCode)));
  await shot('a-room-in-the-app');
  await finger('#roomMenuBtn');
  await finger('#shareBtn');
  await sees(/^Share your screen with “Priya’s room”\?$/, 'the app’s question, opened by the page');
  await shot('asked-from-the-page');
  await tap(/^Share my screen$/);
  await sayYes(sharingNow);
  await kabir.until(J(() => document.querySelector('.screen video')?.videoWidth > 0), 'Priya’s phone', 30000);
  check((await kabir.text('.screen .row span')) === 'Priya is sharing their screen', '“Share your screen” in the room’s menu, and friends see her phone');
  await stage(RED);
  await shows(kabir, 'red');
  await wait(3000);
  check(await page.run(J(() => !window.__jam.audio.paused && window.__jam.connected())), 'the music plays on while she’s in another app');
  if (api >= 29) {
    check(silent(await tones(kabir)), 'the room’s music isn’t sent a second time');
    await stage(RED, 880);
    check(await until(async () => near(await tones(kabir), 880), { what: 'the other app’s sound', timeout: 12000 }).catch(() => false), 'but the sound of the other app is');
  }
  await icon();
  await page.until(J(() => document.querySelector('#shareTitle')?.textContent === 'Stop sharing your screen'), 'her page knowing');
  await wait(1200); await shot('sharing-seen-from-the-page');
  check(await page.run(J(() => !document.querySelector('.screen'))), 'her own page says that she’s sharing, and doesn’t show it to her');
  if (!await page.run(J(() => document.body.classList.contains('sheet')))) await finger('#roomMenuBtn');
  await finger('#shareBtn');
  await kabir.until(J(() => !document.querySelector('.screen')), 'the end', 15000);
  await until(async () => !await sharingNow(), { what: 'the app stopping', timeout: 10000 });
  check(true, 'and “Stop sharing your screen” in the menu ends it');
  await kabir.quit();

  // Two more ways into the app: a friend's invite link, and "Share" in another app.
  const zoya = await inRoom('Zoya'), invite = `${SAFE}/r/${await zoya.run(J(() => window.__jam.S.roomCode))}`;
  await shell('input keyevent HOME'); await wait(1000);
  await shell(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '${invite}' -p ${APP}`);
  await page.until(J(() => document.querySelector('#joinGo')?.offsetParent && document.querySelector('#joinGo').closest('dialog, section')?.textContent.includes('Zoya')), 'the invitation', 25000);
  const button = J(() => { const r = document.querySelector('#joinGo').getBoundingClientRect(); return { bottom: r.bottom * devicePixelRatio }; });
  const early = J(() => { const t = document.createElement('i'), px = c => { t.style.cssText = `position:fixed;visibility:hidden;${c}`; document.body.append(t); const h = t.getBoundingClientRect().height; t.remove(); return Math.round(h); }, b = document.querySelector('#joinGo').getBoundingClientRect(), d = document.querySelector('#joinDialog').getBoundingClientRect(), v = visualViewport; return `inner ${innerHeight} outer ${outerHeight} client ${document.documentElement.clientHeight} seen ${Math.round(v.height)}+${Math.round(v.offsetTop)} | dvh ${px('height:100dvh')} svh ${px('height:100svh')} lvh ${px('height:100lvh')} vh ${px('height:100vh')} fixed ${px('top:0;bottom:0')} body ${Math.round(document.body.getBoundingClientRect().height)} | dialog ${Math.round(d.top)}-${Math.round(d.bottom)} button ${Math.round(b.bottom)} ${document.documentElement.className}`; });
  let last = '', lowest = 0; const since = Date.now();
  while (Date.now() - since < 3000) { const now = await page.run(early); lowest = Math.max(lowest, (await page.run(button)).bottom); if (now !== last) console.log(`  --   ${Date.now() - since} ms: ${last = now}`); await wait(60); }
  const room = web[3] - web[1];
  await shot('an-invite-link');
  check(lowest > 0 && lowest < room, '“Join” can be seen whole from the first moment', `it ends at ${Math.round(lowest)} of ${room} at the lowest`);
  await finger('#joinGo');
  await zoya.until(J(() => window.__jam.S.room.users.some(u => u.name === 'Priya')), 'Priya in Zoya’s room', 20000);
  check(!(await look()).some(n => /url_bar|location_bar/.test(n.id)), 'a friend’s invite link opens in the app and leads into their room');
  // Zoya shares her laptop's screen: Priya makes it large, inside the app.
  await zoya.run(J(() => { navigator.mediaDevices.getDisplayMedia = async () => { const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 }), x = c.getContext('2d'); let n = 0; setInterval(() => { x.fillStyle = '#fff'; x.fillRect(0, 0, 1280, 720); x.fillStyle = '#2456d6'; x.fillRect(0, 0, 1280, 80); x.fillStyle = '#222'; x.font = '40px sans-serif'; x.fillText(`Zoya’s laptop ${n++}`, 60, 200); }, 100); return c.captureStream(10); }; document.querySelector('#shareBtn').click(); }));
  await zoya.tap('dialog.confirm .primary');
  await page.until(J(() => document.querySelector('.screen video')?.videoWidth > 0), 'Zoya’s screen', 40000); await wait(1000); await shot('watching-a-screen');
  const long = J(() => { const v = document.querySelector('.screen video'); return Math.round(v.videoWidth * Math.min(v.offsetWidth / v.videoWidth, v.offsetHeight / v.videoHeight)); }), was = await page.run(long);
  await finger('.screen video');
  await page.until(J(() => document.querySelector('.screen.big')), 'the big view', 15000); await wait(3000); await shot('watching-it-large');
  const now_ = await page.run(long), how = await page.run(J(() => `${innerWidth} x ${innerHeight}${document.querySelector('.screen.turned') ? ', the picture turned' : ''}${document.fullscreenElement ? ', full screen' : ''}`));
  check(now_ > was * 1.6, 'a tap on a shared screen makes it as large as the phone', `${was} before, ${now_} now; ${how}`);
  // Whenever something fills the screen for the first time, Android says so on a card, and takes the back button until "Got it".
  const card = (await look()).find(n => /^got it$/i.test(n.text));
  if (card) { await tapAt((card.box[0] + card.box[2]) / 2, (card.box[1] + card.box[3]) / 2); await wait(1500); await shot('large-without-the-card'); }
  await shell('input keyevent BACK');
  await page.until(J(() => !document.querySelector('.screen.big') && document.querySelector('.stage .screen') && innerWidth < innerHeight), 'the room upright again', 15000);
  check(await page.run(J(() => !!window.__jam.S.roomCode && document.body.dataset.view === 'room')), 'and the back button leads back into the room');
  await zoya.run(J(() => document.querySelector('#shareBtn').click())); await page.until(J(() => !document.querySelector('.screen')), 'the end of sharing', 15000);
  // The room watches a video, and she looks into another app: YouTube has to stop there, so other music takes over on her phone.
  await zoya.run(J(() => window.__jam.socket.emitWithAck('room:settings', { repeat: 'one' }))); // (the video is only 25 seconds long)
  await zoya.run(J(() => window.__jam.socket.emitWithAck('song:add', { tracks: [{ src: 'youtube', ref: 'FAKEVIDEO00' }], mode: 'now' })));
  await page.until(J(() => window.__jam.plan()?.item?.type === 'youtube' && window.__jam.S.room.playing), 'the video in the room', 15000); await wait(6000);
  await shell('input keyevent HOME'); const gone = Date.now();
  const took = await page.until(J(() => document.hidden && !window.__jam.audio.paused && !window.__jam.syncInfo().hush && window.__jam.audio.currentTime > 0.5), 'other music', 15000).then(() => Date.now() - gone, () => 0);
  const trace = J(() => { const j = window.__jam, a = j.audio, i = j.syncInfo(); return `${a.currentTime.toFixed(1)}${a.paused ? ' paused' : ''}${i.hush ? ' hush' : ''} ready${a.readyState} [${i.away}] <${navigator.mediaSession.metadata?.title}> ${j.local?.stopped || ''}`; });
  const at = await page.run(J(() => window.__jam.audio.currentTime));
  for (let i = 0; i < 12; i++) { await wait(1000); console.log(`  --   ${await page.run(trace)}`); }
  const now = await page.run(J(() => ({ t: window.__jam.audio.currentTime, hidden: document.hidden, on: !window.__jam.audio.paused, title: navigator.mediaSession.metadata?.title })));
  check(took && now.hidden && now.on && now.t - at > 9 && !/^Video/.test(now.title), 'the room watches YouTube and she’s in another app: other music plays there', took ? `after ${(took / 1000).toFixed(1)} s, “${now.title}”, ${(now.t - at).toFixed(1)} s of it in 12` : JSON.stringify(now));
  await shot('the-lock-screen-music');
  await page.run(J(() => { const a = window.__jam.audio; window.__ev = []; for (const k of ['pause', 'play', 'playing', 'ended', 'error', 'stalled', 'waiting', 'emptied', 'seeked', 'abort']) a.addEventListener(k, () => window.__ev.push(`${k}@${a.currentTime.toFixed(1)}/${(a.duration || 0).toFixed(1)}${a.error ? ` ${a.error.message}` : ''}`)); a.currentTime = a.duration - 1.5; }));
  const second = await page.until(`() => { const j = window.__jam, i = j.syncInfo(); return i.away && i.away !== ${JSON.stringify(now.title)} && !j.audio.paused && j.audio.currentTime > 1 && i.away; }`, 'a second song', 15000).catch(() => '');
  if (!second) console.log(`  --   ${await page.run(J(() => window.__ev.join(' ')))}`);
  if (!second) for (let i = 0; i < 4; i++) { console.log(`  --   ${await page.run(trace)}`); await wait(700); }
  check(second, 'and another one follows, still in the other app', `“${second}”`);
  // The same video, taken along: from the room's menu into the small window, over to another app, and back.
  await icon();
  await page.until(J(() => !document.hidden && window.__jam.deck() === 'youtube'), 'the video in the room again', 20000).catch(() => {});
  await page.run(J(() => window.__jam.go('room')));
  for (const pause of [0, 300, 2500]) { // from there into another app: at once, or after a look at the Home screen
    const how = pause > 1000 ? 'after a moment' : `after ${pause} ms`, first = !pause;
    await finger('#roomMenuBtn'); if (first) { await wait(900); await shot('the-menu-with-a-video'); }
    if (first) await zoya.until(J(() => window.__yt.getCurrentTime() < 9), 'the video’s beginning', 30000); // (near its end the window has nothing to catch up with)
    await finger('#moreRows button', 'Keep this video if I switch appsIn a small window');
    const small = await openWindow();
    const apart = async () => { const [a, b] = await Promise.all([small.run(J(() => window.__yt.getCurrentTime())), zoya.run(J(() => window.__yt.getCurrentTime()))]), long = 25.4; return ((a - b + 1.5 * long) % long + long) % long - long / 2; }; // (the room begins it again and again)
    if (first) {
      let far = 99;
      await until(async () => Math.abs(far = await apart()) < 1, { what: 'the window catching up', timeout: 10000 }).catch(() => {});
      check(Math.abs(far) < 1, 'the room’s menu opens the window, where the room is in the video', `${far.toFixed(1)} s from Zoya`);
      check((await page.run(J(() => window.__jam.local.stopped))) === 'me', 'and the page itself is quiet');
    }
    await shell('input keyevent HOME'); await wait(pause); await stage(GREEN);
    if (!check(await until(() => isSmall(small), { what: 'the small window', timeout: 15000 }).catch(() => false), `Home, and another app ${how}: the video comes along`)) await why(small);
    await wait(800); await shot(`the-rooms-video-${pause}`);
    await icon(); await page.until(J(() => !document.hidden), 'the page', 15000); await wait(1500);
    if (first) await shot('back-with-the-small-window');
    await page.run(J(() => { window.__taps = []; for (const k of ['pointerdown', 'pointerup', 'pointercancel', 'click']) addEventListener(k, e => window.__taps.push(`${k} ${Math.round(e.clientX)},${Math.round(e.clientY)} ${e.target.id || e.target.className || e.target.tagName}`), true); }));
    await finger('#noticeActions button');
    await closed('the window going').catch(async e => { throw new Error(`${e.message}: ${await page.run(J(() => JSON.stringify({ taps: window.__taps.slice(-6), stopped: window.__jam.local.stopped, window: sessionStorage.getItem('jam:window'), hidden: document.hidden, button: document.querySelector('#noticeActions button')?.getBoundingClientRect().toJSON(), page: [innerWidth, innerHeight, devicePixelRatio] }))).catch(x => x.message)} ${JSON.stringify(web)}`); });
    small.close();
    check(await page.run(J(() => !window.__jam.local.stopped)), '“Join back in” closes the window, and she’s back with the room');
    await wait(1500);
  }
  await shot('back-in-the-room');
  await zoya.run(J(() => window.__jam.socket.emitWithAck('room:settings', { repeat: 'off' })));
  await zoya.run(J(() => window.__jam.socket.emitWithAck('song:add', { tracks: [{ src: 'audius', ref: 'fake6' }], mode: 'now' }))); await wait(500);
  await shell('input keyevent HOME'); await wait(1000);
  await shell(`am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT 'Slow Rain' -n ${APP}/.HomeActivity`);
  await page.until(J(() => document.querySelector('#searchInput')?.value.includes('Slow Rain')), 'the search', 25000);
  await wait(1500); await shot('shared-from-another-app');
  check(true, '“Share” in another app lands in the search', `Chrome opened ${await page.run(J(() => performance.getEntriesByType('navigation')[0].name))}`);
  page.close(); await zoya.quit();
});

console.log(failed ? `\n${failed} failed, ${passed} passed` : `\nAll ${passed} checks passed on ${model}`);
try { execFileSync('sh', ['-c', `adb logcat -d > ${out}/log.txt`], { timeout: 30000 }); } catch { /* the phone is gone */ }
await chrome.stop(); await server.stop(); music.close(); for (const d of doors) d.close();
process.exit(failed ? 1 : 0);

// The signed app, as people download it, with the real site: Chrome has to hide its address bar, because app and site belong together.
//   node tests/android/signed.mjs public/onemeet.apk [folder for pictures]
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { until, wait } from '../helpers.mjs';
import { adb, look, picture, shell } from './phone.mjs';

const [apk, out = '/tmp/phone'] = process.argv.slice(2), APP = 'me.sumitlabs.humtaal';
mkdirSync(out, { recursive: true });
async function shot(name) {
  try {
    await picture(`${out}/${name}.png`);
    const data = execFileSync('python3', ['-c', 'import sys; from PIL import Image; i=Image.open(sys.argv[1]).convert("RGB"); i.resize((460, i.height*460//i.width)).save(sys.stdout.buffer, "JPEG", quality=60)', `${out}/${name}.png`], { maxBuffer: 5e7 }).toString('base64');
    for (let i = 0; i < data.length; i += 4000) console.log(`PICTURE ${name} ${i / 4000} ${data.slice(i, i + 4000)}`);
  } catch (e) { console.log(`  no picture of ${name}: ${e.message}`); }
}
const bar = async () => (await look()).filter(n => /url_bar|location_bar|toolbar|close_button/.test(n.id) && !/progress/.test(n.id)).map(n => `${n.id.split('/').pop()}:${n.text}`).join(', ');
console.log(`Android ${(await shell('getprop ro.build.version.release')).trim()}, Chrome ${(await shell('dumpsys package com.android.chrome')).match(/versionName=(\S+)/)?.[1]}`);
await adb('uninstall', APP).catch(() => {});
await adb('install', '-r', apk);
await shell('svc power stayon true; input keyevent MENU');
if (process.env.EASY !== '0') await shell('echo "chrome --disable-fre --no-first-run --no-default-browser-check" > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line; am set-debug-app --persistent com.android.chrome');
await adb('logcat', '-c').catch(() => {});
const open = () => shell(`am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${APP}/.HomeActivity`);
let failed = 0;
for (const time of ['first', 'second']) {
  await open();
  await until(async () => (await look()).some(n => /Start a room|Create your account|This (morning|afternoon|evening)|Tonight/.test(n.text)), { what: 'the site in the app', timeout: 90000 }).catch(e => { failed++; console.log(`  FAIL ${e.message}`); });
  for (const after of [1, 6]) { await wait(after * 1000); console.log(`  ${time} start, after ${after} s: ${await bar() || 'no bar'}`); }
  await shot(`${time}-start`);
  if (await bar()) { failed++; console.log(`  FAIL ${time} start: an address bar`); } else console.log(`  ok   ${time} start: full screen, no address bar`);
  await shell(`am force-stop ${APP}; am force-stop com.android.chrome`); await wait(1500);
}
// The window for a room's video, with YouTube's real player (the video is the one from YouTube's own manual). YouTube may not play for a
// test computer; then the pictures show what it says instead.
const there = async () => /WatchActivity/.test(await shell('dumpsys activity activities | grep -E "ResumedActivity|mode=pinned" | head -5'));
const watch = q => shell(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'humtaal://watch?${q}'`);
for (let turn = 1; turn <= 5; turn++) { // it went away by itself once, in one of three tries
  await shell('logcat -b all -c').catch(() => {});
  await watch('v=M7lc1UVf-VE&t=5');
  const since = Date.now(), stood = [];
  for (let i = 0; i < 6; i++) { await wait(1500); stood.push(`${((Date.now() - since) / 1000).toFixed(0)} s ${await there() ? 'open' : 'gone'}`); }
  console.log(`  time ${turn}: ${stood.join(', ')}`);
  if (/gone/.test(stood.slice(2).join())) {
    failed++; console.log('  FAIL the window went away by itself');
    console.log((await shell("logcat -d -b events -v time | grep -E 'wm_.*(WatchActivity|humtaal)|am_.*(humtaal|webview|sandboxed|chrome)' | tail -n 40")).slice(0, 6000));
    console.log((await shell("logcat -d -v time | grep -iE 'chromium|cr_|OneMeet|WebView|lowmemory|ActivityManager|ActivityTaskManager' | tail -n 60")).slice(0, 9000));
    await shot(`gone-${turn}`);
  }
  if (turn < 5) { await watch('close=1'); await wait(1500); if (await there()) { failed++; console.log('  FAIL “close” left it open'); } }
}
await wait(4000); await shot('youtube-large');
console.log(`  the window says: ${(await look()).map(n => n.text).filter(Boolean).join(' | ').slice(0, 700)}`);
const mean = async () => JSON.stringify((await shell('dumpsys media_session')).split('\n').filter(l => /state=PlaybackState|package=me/.test(l)).map(l => l.trim().slice(0, 160)));
console.log(`  media: ${await mean()}; sound: ${(await shell('dumpsys audio')).split('\n').filter(l => /AudioPlaybackConfiguration.*state:started/.test(l)).length} playing`);
await shell('input keyevent HOME'); await wait(6000); await shot('youtube-small');
await wait(8000); await shot('youtube-small-later');
console.log(`  small: sound: ${(await shell('dumpsys audio')).split('\n').filter(l => /AudioPlaybackConfiguration.*state:started/.test(l)).length} playing`);
const broke = (await adb('logcat', '-b', 'crash', '-d', '-v', 'raw').catch(() => '')).split('\n').filter(l => l.trim() && !l.startsWith('---------'));
if (broke.length) { failed++; console.log(`  FAIL something crashed: ${broke.slice(0, 12).join(' | ').slice(0, 900)}`); } else console.log('  ok   nothing crashed');
console.log((await adb('logcat', '-d')).split('\n').filter(l => /TWA|TrustedWeb|OriginVerif|AssetLink|digital.?asset|verif.*sumit/i.test(l)).slice(0, 25).join('\n').slice(0, 4000));
process.exit(failed ? 1 : 0);

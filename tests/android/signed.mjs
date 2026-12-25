// The signed app, as people download it, with the real site: Chrome has to hide its address bar, because app and site belong together.
//   node tests/android/signed.mjs public/humtaal.apk [folder for pictures]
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
console.log((await adb('logcat', '-d')).split('\n').filter(l => /TWA|TrustedWeb|OriginVerif|AssetLink|digital.?asset|verif.*sumit/i.test(l)).slice(0, 25).join('\n').slice(0, 4000));
process.exit(failed ? 1 : 0);

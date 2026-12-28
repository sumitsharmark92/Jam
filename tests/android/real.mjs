// The app exactly as people get it, on a phone, with the real site and the real live server. Does it start, does it find both?
// (Signed with a throwaway key, so Chrome keeps its address bar: only the real key proves that app and site belong together.)
//   node tests/android/real.mjs path/to/the.apk [folder for pictures]
import { mkdirSync, readFileSync } from 'node:fs';
import { until } from '../helpers.mjs';
import { adb, look, picture, sees, shell, tap } from './phone.mjs';

const [apk, out = '/tmp/phone'] = process.argv.slice(2), APP = 'me.sumitlabs.humtaal', gradle = readFileSync(new URL('../../android/app/build.gradle.kts', import.meta.url), 'utf8');
const LIVE = /buildConfigField\("String", "LIVE", "\\"(https:[^\\]+)\\""\)/.exec(gradle)[1];
mkdirSync(out, { recursive: true });
let failed = 0;
const check = (ok, label, note = '') => { if (!ok) failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${note ? ` (${note})` : ''}`); };
console.log(`Android ${(await shell('getprop ro.build.version.release')).trim()} (API ${(await shell('getprop ro.build.version.sdk')).trim()}), with ${LIVE}`);
try {
  await adb('install', '-r', apk);
  await shell('svc power stayon true; input keyevent MENU; echo "chrome --disable-fre --no-first-run --no-default-browser-check" > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line; am set-debug-app --persistent com.android.chrome; am force-stop com.android.chrome');
  await adb('logcat', '-b', 'all', '-c').catch(() => {});
  await shell(`am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${APP}/.HomeActivity`);
  await sees(/^(Start a room|Create your account)$/, 'the real site in the app', 90000);
  await picture(`${out}/real-site.png`);
  check((await look()).some(n => /sumit-labs\.me/.test(n.text)), 'the app opens the real site');
  // The live server on the free plan may be asleep, and an older one doesn't know tickets yet.
  let said = '';
  const { version } = await until(async () => { try { const r = await fetch(`${LIVE}/readyz`, { signal: AbortSignal.timeout(70000) }); said = `${r.status} ${r.headers.get('server') || ''}`; return await r.json(); } catch (e) { said += ` ${e.cause?.code || e.name}`; return null; } }, { what: 'the live server', timeout: 150000 })
    .catch(e => { throw new Error(`${e.message} (it said: ${said.trim().slice(-120)})`); });
  const knows = version.split('.').map(Number).reduce((n, x) => n * 100 + x, 0) >= 50200;
  await shell(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'humtaal://screen?ticket=eyJpZCI6InNjcmVlbi0xMjM0NTY3ODkwIn0.abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'`);
  await sees(knows ? /took too long/ : /^Can’t reach OneMeet\./, 'what the live server says', 45000);
  await picture(`${out}/real-answer.png`);
  check(true, knows ? 'the app reaches the real live server, which refuses a made-up ticket' : 'the live server online is an older one, and the app says it can’t reach it', version);
  await tap(/^Back to the room$|^Not now$/);
} catch (e) { failed++; console.log(`  FAIL ${e.message}`); await picture(`${out}/real-FAIL.png`).catch(() => {}); }
const bad = (await adb('logcat', '-b', 'crash', '-d', '-v', 'raw').catch(() => '')).split('\n').filter(l => l.trim() && !l.startsWith('---------'));
check(!bad.length, 'nothing crashed', bad.slice(0, 12).join(' | ').slice(0, 900));
console.log(failed ? `\n${failed} failed` : '\nThe app as people get it works with the real site');
process.exit(failed ? 1 : 0);

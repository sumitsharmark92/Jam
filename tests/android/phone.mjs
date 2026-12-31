// A phone on the other end of adb: looks at its screen, taps like a finger, and takes pictures. A virtual one in the tests, but a
// real one with USB debugging would do as well.
import { execFile } from 'node:child_process';
import { until, wait } from '../helpers.mjs';

export const adb = (...args) => new Promise((ok, no) => execFile('adb', args, { maxBuffer: 5e7, timeout: 60000, encoding: args[0] === 'exec-out' ? 'buffer' : 'utf8' }, (e, out, err) => (e ? no(new Error(`adb ${args.join(' ').slice(0, 200)}: ${String(err || e.message).slice(0, 400)}`)) : ok(out))));
export const shell = command => adb('shell', command);
const plain = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&quot;/g, '"').replace(/&apos;/g, '’').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Everything on the screen right now that has words: [{ text, id, app, x, y, box }]. */
export async function look() {
  for (let i = 0; i < 6; i++) {
    const xml = await shell('rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml').catch(() => '');
    if (xml.includes('<hierarchy')) return [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => {
      const of = name => plain(new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] || ''), box = (/bounds="\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]"/.exec(node) || []).slice(1).map(Number);
      return { text: of('text') || of('content-desc'), id: of('resource-id'), app: of('package'), kind: of('class'), on: of('checked') === 'true', box, x: Math.round((box[0] + box[2]) / 2), y: Math.round((box[1] + box[3]) / 2) };
    });
    await wait(400); // it can't read while something moves
  }
  return [];
}
/** Waits for words on the screen. */
export async function sees(words, what = String(words), timeout = 20000) {
  let last = [];
  try { return await until(async () => { last = await look(); return last.find(n => words.test(n.text)); }, { what, timeout }); } catch (e) { e.message += `. On the screen: ${last.map(n => n.text).filter(Boolean).join(' | ').slice(0, 700)}`; throw e; }
}
export const tapAt = (x, y) => shell(`input tap ${Math.round(x)} ${Math.round(y)}`);
export async function tap(words, what, timeout) { const n = await sees(words, what, timeout); await tapAt(n.x, n.y); return n; }
export const picture = async file => { const { writeFileSync } = await import('node:fs'); writeFileSync(file, await adb('exec-out', 'screencap', '-p')); };
/** What the phone wrote down about crashes, one text for each. `uiautomator`, which reads the screen for look(), crashes now and then too: that's no crash of anybody's app. */
export const crashes = async () => (await adb('logcat', '-b', 'crash', '-d', '-v', 'raw').catch(() => '')).split(/(?=^FATAL EXCEPTION|^\*\*\* \*\*\*)/m)
  .map(c => c.split('\n').filter(l => l.trim() && !l.startsWith('---------')).join('\n')).filter(c => c && !/^FATAL EXCEPTION: UiAutomation\b/.test(c));
/** Opens the notices and folds out the one with these words, so its buttons are there. */
export async function notice(words, button) {
  await shell('cmd statusbar expand-notifications');
  const n = await sees(words, 'the notice');
  if (!(await look()).some(b => button.test(b.text))) {
    const arrow = (await look()).filter(x => /^Expand/i.test(x.text)).sort((a, b) => Math.abs(a.y - n.y) - Math.abs(b.y - n.y))[0];
    if (arrow) await tapAt(arrow.x, arrow.y);
  }
  return sees(button, 'its button');
}
/** Says yes to whatever Android itself asks, until `done`. The words change from version to version. */
export async function sayYes(done, timeout = 45000) {
  const YES = [/^(While using the app|Allow)$/i, /^(Start now|Share screen|Start|Next|Continue)$/i], pressed = [];
  await until(async () => {
    if (await done()) return true;
    const all = (await look()).filter(n => /permissioncontroller|packageinstaller|systemui/.test(n.app) && /Button$/.test(n.kind)), yes = YES.map(r => all.find(n => r.test(n.text))).find(Boolean);
    if (yes) { pressed.push(yes.text); await tapAt(yes.x, yes.y); await wait(900); }
    return false;
  }, { what: 'Android being satisfied', timeout });
  return pressed;
}

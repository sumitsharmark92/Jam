// The website and the Android app have to say the same about each other. If they don't, the app shows an address bar, or Share can't open it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startServer } from '../helpers.mjs';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const APP = 'me.sumitlabs.humtaal', gradle = read('android/app/build.gradle.kts'), manifest = read('android/app/src/main/AndroidManifest.xml');

test('site and app name each other', async () => {
  const [link] = JSON.parse(read('public/.well-known/assetlinks.json'));
  assert.deepEqual([link.target.namespace, link.target.package_name], ['android_app', APP]);
  assert.ok(link.target.sha256_cert_fingerprints.length && link.target.sha256_cert_fingerprints.every(f => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f)));
  assert.ok(gradle.includes(`applicationId = "${APP}"`));
  assert.ok(read('src/utils/android.js').includes(`'${APP}'`));
  assert.deepEqual(JSON.parse(read('public/manifest.webmanifest')).related_applications, [{ platform: 'play', id: APP }]);
  assert.match(gradle, /"statements".*https:\/\/sumit-labs\.me/);
});

test('the link that Share opens is one the app listens to', () => {
  const [, host, scheme] = /`intent:\/\/(\w+)\?ticket=.*;scheme=(\w+);/.exec(read('src/utils/android.js'));
  assert.ok(manifest.includes(`<data android:scheme="${scheme}" android:host="${host}" />`));
});

test('the link that opens and closes the small window for a video is one the app listens to', () => {
  const [, host, scheme, app] = /`intent:\/\/(\w+)\?.*;scheme=(\w+);package=([\w.]+);end`/.exec(read('src/engine/background.js'));
  assert.equal(app, APP);
  assert.ok(manifest.includes(`<data android:scheme="${scheme}" android:host="${host}" />`));
  assert.match(manifest, /WatchActivity"[^>]*supportsPictureInPicture="true"/);
  const kotlin = read('android/app/src/main/kotlin/me/sumitlabs/humtaal/App.kt');
  assert.match(kotlin, /appendQueryParameter\("app", BuildConfig\.VERSION_CODE/, 'the page learns the app’s version from its address');
});

test('the link to Android’s battery page is one the app listens to, and the page offers it only to an app that can', () => {
  const site = read('src/utils/android.js'), [, host, scheme] = /`intent:\/\/(\w+)#Intent;scheme=(\w+);/.exec(site);
  assert.match(manifest, new RegExp(`BatteryActivity"[\\s\\S]*?android:scheme="${scheme}" android:host="${host}"`));
  const since = Number(/BATTERY = (\d+)/.exec(site)[1]), [a, b, c] = JSON.parse(read('package.json')).version.split('.').map(Number);
  assert.ok(since <= a * 10000 + b * 100 + c * 10, 'this version of the app has it');
});

test('“Share” in other apps reaches the site’s search', () => {
  const { action, params } = JSON.parse(read('public/manifest.webmanifest')).share_target, app = JSON.parse(/<string name="share_target"[^>]*>(.*)<\/string>/.exec(read('android/app/src/main/res/values/strings.xml'))[1].replaceAll('\\"', '"'));
  assert.equal(app.action, `https://sumit-labs.me${action}`);
  assert.ok(!action.includes('?'), 'browsers drop what stands after the ? and put the shared text there');
  assert.deepEqual([app.params.title, app.params.text], [params.title, params.text]);
});

test('Chrome can read which app belongs to the site', async () => {
  const server = await startServer(4319);
  try {
    const r = await fetch(`${server.base}/.well-known/assetlinks.json`, { redirect: 'error' });
    assert.deepEqual([r.status, r.headers.get('content-type').split(';')[0]], [200, 'application/json']);
    assert.equal((await r.json())[0].target.package_name, APP);
    assert.equal((await fetch(`${server.base}/.env`)).status, 404);
  } finally { await server.stop(); }
});

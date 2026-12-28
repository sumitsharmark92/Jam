// Asking other people's servers: carefully when they're in trouble, and never anywhere we don't mean to go.
import test, { afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { carefully } from '../../server/breaker.js';
import { cached, fetchJson } from '../../server/sources/util.js';
import { isPublic, probe } from '../../server/sources/probe.js';

const real = globalThis.fetch, wait = ms => new Promise(r => setTimeout(r, ms));
afterEach(() => { globalThis.fetch = real; mock.timers.reset(); });
const to = (status, location) => new Response(null, { status, headers: { location } });

test('a server in trouble is left alone for a while, then asked once', async () => {
  let asked = 0, broken = true;
  const ask = () => carefully('sick.example', async () => { asked++; if (broken) throw new Error('no answer'); return 'fine'; }, { rest: 60 });
  for (let i = 0; i < 20; i++) await assert.rejects(ask());
  assert.equal(asked, 5, 'five times, not twenty');
  await wait(80);
  await Promise.allSettled([ask(), ask(), ask()]);
  assert.equal(asked, 6, 'one of them goes to look');
  await wait(80);
  broken = false;
  assert.equal(await ask(), 'fine');
  assert.deepEqual(await Promise.all([ask(), ask()]), ['fine', 'fine'], 'and it’s back for everyone');
});
test('“no such song” isn’t trouble', async () => {
  globalThis.fetch = async () => new Response('{}', { status: 404 });
  for (let i = 0; i < 12; i++) await assert.rejects(fetchJson('https://api.jamendo.com/x'), e => e.status === 404);
});
test('it goes only to the services we know, wherever they send it', async () => {
  const went = [];
  const say = answers => { went.length = 0; globalThis.fetch = async (url, o) => { went.push([url, o.headers['x-api-key']]); assert.equal(o.redirect, 'manual'); return answers.shift(); }; };
  await assert.rejects(fetchJson('http://169.254.169.254/latest/meta-data'), /isn’t one of ours/);
  for (const bad of ['http://169.254.169.254/x', 'https://evil.example/', 'http://localhost:6379/', 'file:///etc/passwd']) {
    say([to(302, bad)]);
    await assert.rejects(fetchJson('https://api.audius.co/v1/a'), /isn’t one of ours/, bad);
    assert.equal(went.length, 1);
  }
  say([to(302, 'https://discoveryprovider.audius.co/v1/b'), Response.json({ ok: 1 })]);
  assert.deepEqual(await fetchJson('https://api.audius.co/v1/a', { headers: { 'x-api-key': 'k' } }), { ok: 1 });
  assert.deepEqual(went.map(w => w[1]), ['k', undefined], 'the key is for the first one alone');
  say(Array.from({ length: 9 }, () => to(302, '/round')));
  await assert.rejects(fetchJson('https://open.spotify.com/a'), /circles/);
  say([new Response('x'.repeat(6e6))]);
  await assert.rejects(fetchJson('https://open.spotify.com/a'), /too long/);
});
test('an old answer now is better than a new one later', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1e12 });
  let n = 0, broken = false;
  const load = async () => { if (broken) throw new Error('down'); return ++n; }, get = () => cached('test:list', 1000, load);
  assert.equal(await get(), 1);
  assert.equal(await get(), 1);
  mock.timers.tick(2000);
  assert.equal(await get(), 1, 'at once, while a new one is on its way');
  await wait(5);
  assert.equal(await get(), 2);
  broken = true;
  mock.timers.tick(3600 * 1000);
  assert.equal(await get(), 2, 'nobody notices that it’s down');
  mock.timers.tick(26 * 3600 * 1000);
  await assert.rejects(get(), /down/, 'but not for days');
});
test('addresses inside a private network aren’t knocked at', async t => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nonsense']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.equal(isPublic(ip), true, ip);
  let knocked = 0;
  const server = http.createServer((req, res) => { knocked++; if (!req.headers['user-agent']) { res.writeHead(401); return res.end(); } if (req.url === '/away') { res.writeHead(302, { location: 'http://10.0.0.1/' }); return res.end(); } res.writeHead(200, { 'access-control-allow-origin': '*' }); res.end('la'); });
  t.after(() => server.close());
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const here = `http://localhost:${server.address().port}`;
  for (const url of [here, here.replace('localhost', '127.0.0.1'), here.replace('localhost', '2130706433')]) assert.match((await probe(url, { get: http.get })).error, /private/, url);
  assert.equal(knocked, 0);
  assert.match((await probe('http://example.com/')).error, /https/);
  const mayGo = ip => ip === '127.0.0.1' || ip === '::1';
  assert.equal((await probe(here, { get: http.get, mayGo })).ok, true, 'and it says who’s asking');
  assert.equal((await probe(here, { get: http.get, mayGo })).loadsEarly, true);
  assert.match((await probe(`${here}/away`, { get: http.get, mayGo })).error, /private/, 'nor when it’s sent there');
});

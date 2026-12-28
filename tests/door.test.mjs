// Web requests that aren't what they should be: too big, too deep, too slow, too many, from somewhere else.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { person, startServer, until, wait } from './helpers.mjs';

let server, base;
before(async () => { server = await startServer(4170, { METRICS_TOKEN: 'numbers', TURN_URL: 'turn:relay.example', TURN_SECRET: 'relay-secret' }); ({ base } = server); });
after(() => server.stop());
const JSON_TYPE = { 'content-type': 'application/json' };
const ask = async (path, options) => { const r = await fetch(base + path, options); return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) }; };
const report = (body, headers = JSON_TYPE) => ask('/api/report', { method: 'POST', body, headers });
const raw = (text, { port = 4170, end = false } = {}) => new Promise(done => { const s = net.connect(port, 'localhost', () => { s.write(text); if (end) s.end(); }); let got = ''; s.on('data', d => { got += d; }); s.on('error', () => {}); s.on('close', () => done(got)); });

describe('the door', () => {
  test('every answer has a name, and a “no” always looks the same', async () => {
    const [a, b] = [await ask('/healthz'), await ask('/healthz')];
    assert.match(a.headers.get('x-request-id'), /^[0-9a-f-]{13}$/);
    assert.notEqual(a.headers.get('x-request-id'), b.headers.get('x-request-id'));
    for (const [path, status, options] of [['/api/search', 400], ['/api/search?q=a&kind=everything', 400], [`/api/search?q=${'x'.repeat(501)}`, 400], ['/api/search?q=a&videos=maybe', 400], ['/api/library', 401], ['/api/room/nope', 400],
      ['/api/nothing-here', 404], ['/metrics', 404], ['/api/search?q=a', 405, { method: 'POST' }], ['/api/config', 405, { method: 'DELETE' }], ['/api/room/%E0%A4%A', 400]]) {
      const r = await ask(path, options);
      assert.equal(r.status, status, path);
      assert.equal(r.body.ok, false, path);
      assert.ok(r.body.error && r.body.ref === r.headers.get('x-request-id'), path);
      assert.doesNotMatch(JSON.stringify(r.body), /node_modules|\.js|Error:/);
    }
    assert.equal((await ask('/api/config', { method: 'DELETE' })).headers.get('allow'), 'GET');
    assert.equal((await fetch(`${base}/api/config`, { method: 'HEAD' })).status, 200);
  });
  test('the rules for the browser come with everything', async () => {
    for (const path of ['/', '/api/config', '/api/nothing-here', '/nothing-here']) {
      const { headers } = await fetch(base + path), csp = headers.get('content-security-policy');
      assert.match(csp, /script-src 'self' https:\/\/www\.youtube\.com https:\/\/s\.ytimg\.com;/);
      assert.match(csp, /style-src-elem 'self'/);
      assert.doesNotMatch(csp, /unsafe-eval|google\.com/);
      assert.deepEqual(['x-content-type-options', 'x-frame-options', 'referrer-policy', 'x-powered-by'].map(h => headers.get(h)), ['nosniff', 'DENY', 'strict-origin-when-cross-origin', null], path);
      assert.match(headers.get('strict-transport-security'), /max-age=31536000/);
    }
  });
  test('what’s sent along: JSON, not too much, not too deep, from our own pages', async () => {
    assert.equal((await report('{"message":"x"}')).status, 200);
    assert.equal((await report('{"message":"x"}', { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await report('{"message":')).status, 400);
    assert.equal((await report('['.repeat(500) + ']'.repeat(500))).status, 400);
    assert.equal((await report(JSON.stringify({ message: '['.repeat(500) }))).status, 200, 'brackets in a text are only text');
    assert.equal((await report('[1]')).status, 400);
    assert.equal((await report(JSON.stringify({ message: 'x'.repeat(2e6) }))).status, 413, 'and the browser gets to hear it');
    assert.equal((await report('{"message":"x"}', { ...JSON_TYPE, origin: 'https://evil.example' })).status, 403);
    assert.equal((await report('{"message":"x"}', { ...JSON_TYPE, origin: base })).status, 200);
    const t0 = Date.now(), huge = await raw(`POST /api/report HTTP/1.1\r\nHost: localhost:4170\r\nContent-Type: application/json\r\nContent-Length: 900000000\r\n\r\n{`);
    assert.match(huge, /^HTTP\/1\.1 413 /);
    assert.ok(Date.now() - t0 < 2000, 'nobody waits for 900 MB');
  });
  test('a head that’s far too big is refused', async () => {
    assert.match(await raw(`GET /healthz HTTP/1.1\r\nHost: localhost\r\nX-Big: ${'x'.repeat(20000)}\r\n\r\n`), /^HTTP\/1\.1 431 /);
  });
  test('every visitor gets a password for the relay that ends by itself, and never its secret', async () => {
    const { body } = await ask('/api/config'), relay = body.iceServers.at(-1);
    assert.ok(Number(relay.username.split(':')[0]) * 1000 > Date.now() + 23 * 3600e3 && relay.credential.length === 28);
    assert.doesNotMatch(JSON.stringify(body), /relay-secret/);
  });
  test('it’s all counted, by address and how it went', async () => {
    const text = await (await fetch(`${base}/metrics`, { headers: { authorization: 'Bearer numbers' } })).text();
    for (const line of ['jam_requests_total{route="report",status="2xx"}', 'jam_requests_total{route="report",status="4xx"}', 'jam_request_health_ms{quantile="0.99"}', 'jam_storage_waiting 0']) assert.ok(text.includes(line), line);
  });
});

test('too many: a few get through, then the visitor hears when to come back', async t => {
  const strict = await startServer(4171, { JAM_LIMIT_SCALE: '1' });
  t.after(() => strict.stop());
  const all = await Promise.all(Array.from({ length: 30 }, () => fetch(`${strict.base}/api/report`, { method: 'POST', body: '{}', headers: JSON_TYPE })));
  assert.equal(all.filter(r => r.status === 200).length, 20);
  assert.ok(Number(all.find(r => r.status === 429).headers.get('retry-after')) > 0);
  const invites = await Promise.all(Array.from({ length: 300 }, () => fetch(`${strict.base}/r/ABCDEF`).then(r => r.status)));
  assert.ok(invites.every(s => s === 200), 'an invite opens all the same, only without its preview');
  const seen = new Set();
  for (let i = 0; i < 20 && !seen.has(429); i++) for (const s of await Promise.all(Array.from({ length: 500 }, () => fetch(`${strict.base}/robots.txt`).then(r => { r.body.cancel(); return r.status; })))) seen.add(s); // (a slow computer needs more: places come back all the while)
  assert.deepEqual([...seen].sort(), [200, 429]);
});
test('slow ones lose their place; a proxy’s idle connection doesn’t', { timeout: 60000 }, async () => {
  const idle = net.connect(4170, 'localhost');
  let answers = 0, closed = false;
  idle.on('data', d => { answers += (String(d).match(/HTTP\/1\.1 200/g) || []).length; });
  idle.on('close', () => { closed = true; });
  idle.write('GET /healthz HTTP/1.1\r\nHost: localhost\r\n\r\n');
  const t0 = Date.now(), slow = await raw('GET /healthz HTTP/1.1\r\nHost: localhost\r\nX-Slow: ');
  assert.match(slow, /^HTTP\/1\.1 408 /);
  assert.ok(Date.now() - t0 < 30000);
  assert.equal(closed, false);
  idle.write('GET /healthz HTTP/1.1\r\nHost: localhost\r\n\r\n');
  await until(() => answers === 2);
  idle.destroy();
});
test('the longest nonsense from one guest holds up nobody', async () => {
  const bad = person(base, 'Mallory'), good = person(base, 'Asha');
  await bad.create(); await good.create();
  let worst = 0;
  const watch = (async () => { for (let i = 0; i < 40; i++) { const t0 = performance.now(); await good.ask('time:ping', { t0: 1 }); worst = Math.max(worst, performance.now() - t0); await wait(20); } })();
  for (const piece of ['\u007f', ' \n', '\u200d']) bad.socket.emit('chat:send', { text: piece.repeat(450000 / piece.length) });
  bad.socket.io.engine.write(`2["chat:send",{"text":${'['.repeat(100000)}${']'.repeat(100000)}}]`); // (the client itself couldn't write this)
  await watch;
  assert.ok(worst < 1000, `${Math.round(worst)} ms`);
  bad.close(); good.close();
});
test('the same message sent twice is said once', async () => {
  const a = person(base, 'Asha'), b = person(base, 'Bilal');
  const { state: { code } } = await a.create();
  await b.join(code);
  const [one, two] = [await a.ask('chat:send', { text: 'hello', cid: 'c-1' }), await a.ask('chat:send', { text: 'hello', cid: 'c-1' })];
  assert.ok(one.ok && two.ok);
  assert.equal(two.id, one.id);
  await a.ask('chat:send', { text: 'after', cid: 'c-2' });
  await until(() => b.chat.some(m => m.text === 'after'));
  assert.equal(b.chat.filter(m => m.text === 'hello').length, 1);
  a.close(); b.close();
});
test('somebody who floods a connection is cut off, and only they', async () => {
  const bad = person(base, 'Mallory'), good = person(base, 'Asha');
  await bad.create(); await good.create();
  const cut = new Promise(r => bad.socket.once('disconnect', r));
  for (let i = 0; i < 30; i++) bad.socket.emit('chat:send', { text: 'x'.repeat(900000) });
  await cut;
  assert.ok((await good.ask('chat:send', { text: 'still here' })).ok);
  good.close();
});

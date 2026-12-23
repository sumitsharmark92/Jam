// What one person can't do to everyone else: hide behind made-up addresses, hold up the music search, or take every connection.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { person, startServer, wait } from './helpers.mjs';

const RUDE = '198.51.100.7', KIND = '198.51.100.8'; // addresses kept for examples, nobody's
/** What a proxy in front of the server passes on: whatever the visitor claimed, and then the address it saw itself. */
const from = (ip, claim = '') => ({ 'x-forwarded-for': claim ? `${claim}, ${ip}` : ip });
let catalogue, server;
const asked = [];
before(async () => {
  // A small Audius: every song exists, and it notes what it was asked.
  catalogue = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), one = url.pathname.match(/\/tracks\/(\w+)$/)?.[1];
    asked.push({ at: Date.now(), path: url.pathname, q: url.searchParams.get('query') });
    const song = id => ({ id, title: `Song ${id}`, duration: 180, user: { id: 'u1', name: 'Artist' }, genre: 'Pop' });
    res.setHeader('content-type', 'application/json');
    if (url.pathname.startsWith('/json')) return res.end('[]'); // radio
    res.end(JSON.stringify({ data: one && one !== 'search' && one !== 'trending' ? song(one) : [song(`hit${asked.length}`)] }));
  });
  await new Promise(r => catalogue.listen(0, r));
  const api = `http://localhost:${catalogue.address().port}`;
  server = await startServer(4281, { JAM_LIMIT_SCALE: '1', AUDIUS_API: api, RADIO_API: api, MAX_CONNECTIONS_PER_ADDRESS: '30' });
});
after(async () => { await server?.stop(); catalogue?.closeAllConnections(); catalogue?.close(); });

test('a made-up address doesn’t get anyone around the limits', async () => {
  const look = headers => fetch(`${server.base}/api/room/ABCDEF`, { headers }).then(r => r.status);
  const seen = [];
  for (let i = 0; i < 260; i += 20) seen.push(...await Promise.all(Array.from({ length: 20 }, (_, n) => look(from(RUDE, `203.0.113.${(i + n) % 250}`)))));
  assert.ok(seen.includes(429), 'a different claim every time, and still one visitor');
  assert.equal(await look(from(KIND)), 200, 'somebody else isn’t held up');
});

test('one person’s thousand songs don’t hold up anyone else’s search', async () => {
  const rude = person(server.base, 'Rude', undefined, { extraHeaders: from(RUDE) });
  await rude.create();
  asked.length = 0;
  const id = i => `flood${i.toString(36).padStart(5, '0')}`;
  for (let i = 0; i < 40; i++) rude.socket.emit('song:add', { tracks: Array.from({ length: 50 }, (_, n) => ({ src: 'audius', ref: id(i * 50 + n) })) });
  await wait(600);
  const t0 = Date.now();
  const r = await fetch(`${server.base}/api/search?q=raining&kind=songs`, { headers: from(KIND), signal: AbortSignal.timeout(8000) }).then(x => x.json()).catch(e => ({ error: e.name }));
  assert.equal(r.songs?.length, 1, `an answer (${r.error || 'none'} after ${Date.now() - t0} ms)`);
  assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
  await wait(500);
  const before = asked.length;
  rude.close();
  assert.ok(before < 60, `${before} lookups so far`);
});

test('pressing a button a hundred times a second doesn’t flood the room', async () => {
  const host = person(server.base, 'Host', undefined, { extraHeaders: from(KIND) }), rude = person(server.base, 'Rude', undefined, { extraHeaders: from(RUDE) });
  await host.create({ privacy: 'public' });
  await rude.join(host.room.code);
  await host.ask('song:add', { tracks: ['aaaaaaa', 'bbbbbbb', 'ccccccc'].map(ref => ({ src: 'audius', ref })), mode: 'queue' });
  await rude.sees(r => r.queue.length >= 2, 'the queue');
  const { id } = rude.room.queue[0], before = host.states;
  const answers = await Promise.all(Array.from({ length: 400 }, () => rude.ask('queue:vote', { id })));
  const refused = answers.filter(a => !a.ok);
  assert.ok(refused.length >= 280, `${refused.length} of 400 refused`);
  assert.match(refused[0].error, /very fast/);
  await wait(200);
  assert.ok(host.states - before <= 120, `${host.states - before} updates for everyone`);
  assert.equal((await host.ask('queue:vote', { id })).ok, true, 'the host still can');
  host.close(); rude.close();
});

test('one address can’t take every connection', async () => {
  const many = Array.from({ length: 45 }, (_, i) => person(server.base, `P${i}`, undefined, { extraHeaders: from(RUDE) }));
  const friend = person(server.base, 'Friend', undefined, { extraHeaders: from(KIND) });
  try {
    await wait(900);
    const open = many.filter(p => p.socket.connected).length;
    assert.ok(open <= 30, `${open} open`);
    assert.equal(friend.socket.connected, true);
    many.forEach(p => p.close());
    await wait(300);
    const again = person(server.base, 'Again', undefined, { extraHeaders: from(RUDE) });
    many.push(again);
    await wait(300);
    assert.equal(again.socket.connected, true, 'and a place is free again once they go');
  } finally { for (const p of [...many, friend]) p.close(); }
});

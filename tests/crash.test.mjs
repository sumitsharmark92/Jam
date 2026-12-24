// A server that dies without a word (kill -9, out of memory, a power cut). What people said and heard in the last seconds
// isn't in the database yet. With storage it's written down there as well, and another copy finishes the job.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import { startSupabase } from './pretend-supabase.mjs';
import { person, startServer, until } from './helpers.mjs';

const PORT = 4291, tokens = {}, skip = spawnSync('redis-server', ['--version']).status !== 0 && 'redis-server isn’t installed';
let s, redis;
// Saves come once a minute here, so whatever reaches the database sooner was brought there by another copy.
const env = more => ({ ...s.env, REDIS_URL: 'redis://127.0.0.1:6396', SESSION_SECRET: 'the-same-for-every-copy', JAM_FAKE_MUSIC: '', JAM_SAVE_MS: '60000', JAM_BEAT_MS: '400', ...more });
const join = (server, name) => person(server.base, name, undefined, { auth: { token: tokens[name].access_token } });
const count = async (sql, ...args) => (await s.db.query(`select count(*)::int as n from ${sql}`, args)).rows[0].n;
const readable = async (name, q) => (await s.api(tokens[name].access_token, 'history.chat', { q })).messages.map(m => m.text).sort();
/** Ready once it has asked the database what was deleted: from then on nothing is saved for a minute. */
const start = async (port, more) => { const server = await startServer(port, env(more)); await until(async () => (await (await fetch(`${server.base}/readyz`)).json()).saving.last !== null, { what: 'the first save' }); return server; };
const kill = server => new Promise(r => { server.child.once('exit', r); server.child.kill('SIGKILL'); });
before(async () => {
  if (skip) return;
  redis = spawn('redis-server', ['--port', '6396', '--save', '', '--appendonly', 'no', '--loglevel', 'warning'], { stdio: 'ignore' });
  s = await startSupabase(4290);
  for (const n of ['Asha', 'Bilal', 'Chitra']) { assert.ok((await s.signup(n)).ok); tokens[n] = await s.signin(n); }
});
after(async () => { await s?.stop(); redis?.kill(); });

test('killed without a word: what was said, played, deleted and reported still reaches the history', { skip }, async t => {
  const first = await start(PORT);
  const asha = join(first, 'Asha'), bilal = join(first, 'Bilal');
  await asha.create({ roomName: 'Last seconds' });
  await bilal.join(asha.room.code);
  await asha.ask('song:add', { track: { src: 'link', url: 'https://cdn.example.com/songs/evening.mp3' }, mode: 'now' });
  const { id: oops } = await bilal.ask('chat:send', { text: 'crash: said by mistake' });
  await bilal.ask('chat:delete', { id: oops });
  const { id } = await bilal.ask('chat:send', { text: 'crash: the last words' });
  await asha.ask('chat:react', { id, emoji: '❤️' });
  assert.ok((await asha.ask('report', { kind: 'message', id, reason: 'rude', note: 'crash' })).ok);
  await bilal.ask('room:leave');
  assert.ok((await asha.ask('chat:send', { text: 'crash: after Bilal' })).ok);
  await kill(first);
  const died = Date.now();
  assert.equal(await count("app.messages where text like 'crash:%'"), 0, 'nothing was saved yet');

  const second = await start(PORT + 1);
  t.after(() => second.stop());
  await until(async () => await count("app.messages where text like 'crash:%'") === 2, { what: 'the messages' });
  assert.deepEqual(await readable('Asha', 'crash'), ['crash: after Bilal', 'crash: the last words']);
  assert.deepEqual(await readable('Bilal', 'crash'), ['crash: the last words'], 'what was said after he left still isn’t his to read');
  assert.deepEqual(await readable('Chitra', 'crash'), []);
  assert.equal(await count('app.removed where id = $1', oops), 1, 'what was deleted stays deleted');
  assert.equal(await count("app.reports where note = 'crash'"), 1);
  assert.equal(await count("app.messages where id = $1 and reactions = '{\"❤️\": 1}'", id), 1);
  const { songs } = await s.api(tokens.Bilal.access_token, 'history.songs');
  assert.deepEqual(songs.map(x => x.by), ['Asha']);
  const { rows: [{ until: there }] } = await s.db.query("select max(extract(epoch from last_at) * 1000)::float8 as until from app.visits where room_id = (select id from app.rooms where name = 'Last seconds')");
  assert.ok(there <= died, `people were there until the server died, not ${Math.round(there - died)} ms longer: what others say while they’re away isn’t theirs to read`);
});

test('one of two copies dies: the other one finishes its job, while its people are already back', { skip }, async t => {
  const [one, two] = await Promise.all([start(PORT + 2), start(PORT + 3)]);
  t.after(() => two.stop());
  const asha = join(one, 'Asha'), bilal = join(two, 'Bilal');
  await asha.create({ roomName: 'Two copies' });
  await bilal.join(asha.room.code);
  for (let i = 0; i < 5; i++) assert.ok((await asha.ask('chat:send', { text: `pair: ${i}` })).ok);
  for (const n of ['one', 'two']) assert.ok((await bilal.ask('song:add', { track: { src: 'link', url: `https://cdn.example.com/songs/${n}.mp3` } })).ok);
  assert.ok((await asha.ask('media:next')).ok);
  await kill(one);
  const again = join(two, 'Asha');
  assert.ok((await again.join(asha.room.code)).ok);
  assert.ok((await again.ask('chat:send', { text: 'pair: back again' })).ok);
  await until(async () => await count("app.messages where text like 'pair:%'") >= 5, { what: 'the messages of the copy that died' });
  await two.stop(); // it saves its own last words
  assert.equal(await count("app.messages where text like 'pair:%'"), 6, 'each of them once');
  assert.equal((await readable('Asha', 'pair')).length, 6);
  assert.equal((await readable('Bilal', 'pair')).length, 6);
  assert.deepEqual((await s.api(tokens.Bilal.access_token, 'history.songs')).songs.filter(x => x.roomName === 'Two copies').map(x => x.by), ['Bilal', 'Bilal'], 'who added a song is known on the other copy too');
});

test('a deploy while the database is asleep: the next server saves what the last one couldn’t', { skip }, async t => {
  const first = await start(PORT + 4);
  const asha = join(first, 'Asha');
  await asha.create({ roomName: 'Asleep' });
  assert.ok((await asha.ask('chat:send', { text: 'asleep: are you there?' })).ok);
  s.state.down = true;
  await first.stop();
  s.state.down = false;
  const second = await start(PORT + 5);
  t.after(() => second.stop());
  await until(async () => (await readable('Asha', 'asleep')).length === 1, { what: 'her message' });
});

test('a mistake nobody expected: it saves, lets everyone go, and ends with an error so that the host starts it anew', { skip }, async () => {
  // A timer that fails when it gets a signal: no message from a browser is involved, so nothing catches it.
  const mistake = `data:text/javascript,${encodeURIComponent("process.on('SIGUSR2', () => setTimeout(() => { throw new Error('a mistake in a timer'); }));")}`;
  const server = await start(PORT + 6, { NODE_OPTIONS: `--import ${mistake}` });
  const asha = join(server, 'Asha');
  await asha.create({ roomName: 'Mistake' });
  assert.ok((await asha.ask('chat:send', { text: 'mistake: still here?' })).ok);
  const early = net.connect(PORT + 6, '127.0.0.1'); // browsers and proxies open connections in advance, and it would be waited for, like a phone without signal
  await new Promise(r => early.once('connect', r));
  const gone = new Promise(r => asha.socket.once('disconnect', r)), ended = new Promise(r => server.child.once('exit', (code, signal) => r({ code, signal }))), t0 = Date.now();
  server.child.kill('SIGUSR2');
  assert.deepEqual(await ended, { code: 1, signal: null });
  assert.ok(Date.now() - t0 < 2500, `it took ${Date.now() - t0} ms to end, and until then nobody can come back`);
  await gone;
  assert.equal(await count("app.messages where text like 'mistake:%'"), 1, 'it saved the message itself: no other copy was there to do it');
});

test('an address that’s taken already: it says so and ends, instead of waiting for nothing', { skip }, async t => {
  const first = await start(PORT + 6);
  t.after(() => first.stop());
  const { status, stderr } = spawnSync(process.execPath, ['jamroom-server.js'], { env: { ...process.env, ...env(), LOG_LEVEL: 'error', PORT: String(PORT + 6) }, encoding: 'utf8', timeout: 9000 });
  assert.equal(status, 1);
  assert.match(stderr, /EADDRINUSE/);
});

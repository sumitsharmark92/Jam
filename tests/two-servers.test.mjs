// Two copies of the server sharing one Redis, the way it runs in production: people land on either copy
// at random, one copy can die at any moment, and nobody should notice.
//   node --test tests/two-servers.test.mjs
// Uses REDIS_TEST_URL if set, otherwise starts a private redis-server. Skipped when there's neither.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import Redis from 'ioredis';
import { startFakeMusic } from './fake-music.mjs';
import { person, startServer, until, wait } from './helpers.mjs';
import { positionAt } from '../shared/timeline.js';

const PORT = 6397;
const own = !process.env.REDIS_TEST_URL && spawnSync('redis-server', ['--version']).status === 0;
const url = process.env.REDIS_TEST_URL || (own ? `redis://127.0.0.1:${PORT}` : '');
const fake = i => ({ src: 'audius', ref: `fake${i}` });
const link = name => ({ src: 'link', url: `https://music.example/${name}.mp3` });

describe('two server copies, one Redis', { skip: url ? false : 'no Redis here: install redis-server or set REDIS_TEST_URL' }, () => {
  let redis, music, one, two;
  const open = [];
  const at = (server, name, id) => { const p = person(server.base, name, id); open.push(p); return p; };
  /** `n` people in one room, half on each copy. */
  const crowd = async (n, settings = {}) => {
    const people = Array.from({ length: n }, (_, i) => at(i % 2 ? two : one, `P${i + 1}`));
    const { state } = await people[0].create({ roomName: 'Split' });
    await people[0].ask('room:settings', { autoplay: false, ...settings });
    const joined = await Promise.all(people.slice(1).map(p => p.join(state.code)));
    assert.ok(joined.every(j => j.ok), 'everyone got in');
    await people[0].sees(r => r.users.length === n, `${n} people`);
    return { people, code: state.code };
  };
  const env = () => ({ JAM_FAKE_MUSIC: music.url, REDIS_URL: url, SESSION_SECRET: 'two-copies-share-a-secret', JAM_BEAT_MS: '500', JAM_HOST_GRACE_MS: '1500' });

  const startRedis = async () => {
    redis = spawn('redis-server', ['--port', String(PORT), '--save', '', '--appendonly', 'no', '--loglevel', 'warning'], { stdio: 'ignore' });
    await until(() => new Promise(r => { const s = net.connect(PORT, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); }), { what: 'redis' });
  };

  before(async () => {
    process.on('exit', () => redis?.kill('SIGKILL'));
    if (own) await startRedis();
    music = await startFakeMusic(4131);
    [one, two] = await Promise.all([startServer(4132, env()), startServer(4133, env())]);
  });
  after(async () => {
    open.forEach(p => p.close());
    await Promise.all([one?.stop(), two?.stop()]);
    music?.close(); redis?.kill();
  });

  test('friends on different copies share one room and one clock', async () => {
    const { people: [a, b] } = await crowd(2);
    await a.ask('song:add', { track: fake(4), mode: 'now' });
    await b.sees(r => r.media?.title === a.room.media?.title && r.playing, 'the same song');
    assert.equal(b.room.media.id, a.room.media.id);
    assert.equal(b.room.at, a.room.at);
    await a.ask('player:pause');
    await b.sees(r => !r.playing, 'the pause');
    await b.ask('chat:send', { text: 'hello from the other copy' });
    await until(() => a.chat.some(m => m.text === 'hello from the other copy'), { what: 'the message' });
  });

  test('fifteen people walk in at the same moment, and every one of them sees all the others', async () => {
    for (let round = 0; round < 3; round++) {
      const { people } = await crowd(15);
      for (const p of people) await p.sees(r => r.users.length === 15, 'everybody', 1500);
    }
  });

  test('twenty people on two copies add a song at the same moment: none is lost', async () => {
    const { people } = await crowd(20);
    await people[0].ask('song:add', { track: fake(4), mode: 'now' });
    await Promise.all(people.map(p => p.sees(r => r.media, 'a song on')));
    const answers = await Promise.all(people.map((p, i) => p.ask('song:add', { track: link(`song-${i}`) })));
    assert.ok(answers.every(x => x.ok), JSON.stringify(answers.filter(x => !x.ok)));
    for (const p of [people[0], people[1]]) await p.sees(r => r.queue.length === 20, 'all 20 songs');
    const late = at(two, 'Late');
    await late.join(people[0].room.code);
    assert.equal(late.room.queue.length, 20, 'and they were all saved');
  });

  test('votes and messages sent at the same moment all count', async () => {
    const { people } = await crowd(16);
    await people[0].ask('song:add', { tracks: [fake(4), fake(1), fake(2)], mode: 'now' });
    await Promise.all(people.map(p => p.sees(r => r.queue.length === 2, 'a queue')));
    const { id } = people[0].room.queue[1];
    await Promise.all(people.map(p => p.ask('queue:vote', { id })));
    await people[0].sees(r => r.queue[0].id === id && r.queue[0].votes === 16, '16 votes, now first');
    await Promise.all(people.map(p => p.ask('chat:send', { text: `hi from ${p.name}` })));
    const late = at(one, 'Late');
    await late.join(people[0].room.code);
    assert.equal(late.chat.filter(m => m.text?.startsWith('hi from')).length, 16);
  });

  test('a song ends once, and everyone moves to the same next song', async () => {
    const { people } = await crowd(6);
    await people[0].ask('song:add', { tracks: [fake(3), fake(1), fake(2)], mode: 'now' });
    await people[1].sees(r => r.queue.length === 2 && r.playing, 'music');
    const next = people[1].room.queue[0].id;
    await people[0].ask('player:seek', { position: 18.5 });
    await Promise.all(people.map(p => p.sees(r => r.media?.id === next && r.queue.length === 1, 'the next song', 8000)));
    await wait(2500); // time for the second copy's timer to fire too
    assert.equal(new Set(people.map(p => `${p.room.media.id} ${p.room.at}`)).size, 1);
    assert.equal(people[0].room.queue.length, 1, 'only one song was used up');
    assert.equal(people[0].chat.filter(m => m.system && m.text.startsWith('Now playing')).length, 1, 'and it was announced once');
  });

  test('Guess the Song runs one clock across copies', async () => {
    const { people: [a, b, c, d] } = await crowd(4);
    assert.ok((await a.ask('game:start', { query: 'Trending', mode: 'tap', rounds: 3, seconds: 10 })).ok);
    const all = [a, b, c, d];
    for (const round of [1, 2]) {
      await Promise.all(all.map(p => p.sees(r => r.game?.status === 'round' && r.game.round === round, `round ${round}`, 12000)));
      const answers = await Promise.all(all.map(p => p.ask('game:answer', { round, choice: 0 })));
      assert.ok(answers.every(x => x.ok), JSON.stringify(answers));
      assert.equal(new Set(answers.map(x => x.correct)).size, 1, 'the same choice is right or wrong for everyone');
      assert.ok(answers.filter(x => x.first).length <= 1, 'only one person was first');
      await Promise.all(all.map(p => p.sees(r => r.game?.status === 'reveal' && r.game.round === round, 'the answer', 4000)));
    }
    const boards = all.map(p => JSON.stringify(p.room.game.scores));
    assert.equal(new Set(boards).size, 1, 'one scoreboard');
    await a.ask('game:stop');
  });

  test('introductions between browsers and shared files work across copies', async () => {
    const { people: [a, b] } = await crowd(2);
    const got = new Promise(r => b.socket.once('rtc:signal', r));
    a.socket.emit('rtc:signal', { to: b.socket.id, data: { kind: 'request', hello: 1 } });
    assert.deepEqual((await got).data, { kind: 'request' }, 'and nothing else slips through with it');
    const id = 'a'.repeat(32);
    a.socket.emit('file:have', { ids: [id] });
    await until(async () => (await b.ask('file:find', { id })).from?.includes(a.socket.id), { what: 'the file’s owner' });
  });

  test('someone removed by a host on the other copy is really out', async () => {
    const { people: [a, b, c], code } = await crowd(3);
    assert.ok((await a.ask('user:kick', { id: b.socket.id })).ok);
    await c.sees(r => r.users.length === 2, 'two people left');
    assert.equal((await b.ask('chat:send', { text: 'still here?' })).reason, 'no_room');
    assert.equal((await b.ask('song:add', { track: link('sneaky') })).reason, 'no_room');
    assert.equal((await b.join(code)).reason, 'banned');
  });

  test('without SESSION_SECRET, both copies sign with one shared secret', async () => {
    const plain = { ...env(), SESSION_SECRET: '' };
    const [x, y] = await Promise.all([startServer(4134, { ...plain, SECRET_FILE: '/dev/null/x' }), startServer(4135, { ...plain, SECRET_FILE: '/dev/null/y' })]);
    const a = person(x.base, 'Asha', 'same-id'), b = person(y.base, 'Asha', 'same-id');
    const { state, pass } = await a.create();
    const r = await b.join(state.code);
    assert.equal(r.pass, pass, 'the same person gets the same signed pass from either copy');
    a.close(); b.close();
    await Promise.all([x.stop(), y.stop()]);
  });

  test('settings, roles and the end of a room reach the other copy', async () => {
    const { people: [a, b], code } = await crowd(2);
    await a.ask('user:role', { id: b.socket.id, role: 'cohost' });
    await b.sees(r => r.users.find(u => u.name === 'P2')?.role === 'cohost', 'the new role');
    await a.ask('song:add', { tracks: [fake(4), fake(1)], mode: 'now' });
    assert.ok((await b.ask('player:pause')).ok, 'a co-host on the other copy can pause');
    await a.sees(r => !r.playing, 'the pause');
    const ended = new Promise(r => b.socket.once('room:ended', r));
    assert.ok((await a.ask('room:end')).ok);
    await ended;
    assert.equal((await b.ask('chat:send', { text: 'anyone?' })).reason, 'no_room');
    const late = at(one, 'Late');
    assert.equal((await late.join(code)).reason, 'not_found');
  });

  test('the host’s copy dies and they never come back: someone else takes over, nobody lingers in the list', async () => {
    const { people: [a, b] } = await crowd(4);
    await a.ask('song:add', { tracks: [fake(4), fake(1)], mode: 'now' });
    await b.sees(r => r.playing, 'music');
    one.child.kill('SIGKILL');
    await b.sees(r => r.users.length === 2 && r.users.every(u => ['P2', 'P4'].includes(u.name)), 'the lost people gone from the list', 6000);
    await b.sees(r => ['P2', 'P4'].includes(r.hostName), 'a new host', 6000);
    assert.equal(b.room.playing, true, 'the music never stopped');
    one = await startServer(4132, env());
  });

  test('one copy is killed mid-song: the music, the next song and the host’s rights survive', async () => {
    const { people: [a, b, c], code } = await crowd(3);
    await a.ask('song:add', { tracks: [fake(3), fake(1), fake(2)], mode: 'now' });
    await b.sees(r => r.playing && r.queue.length === 2, 'music');
    await a.ask('player:seek', { position: 14 });
    await b.sees(r => r.position === 14, 'the jump');
    const next = b.room.queue[0].id;
    one.child.kill('SIGKILL'); // no goodbye
    await b.sees(r => r.media?.id === next, 'the next song, started by the copy that is left', 12000);
    // The people from the dead copy come back on the other one.
    const back = at(two, 'P1', a.clientId);
    const r = await back.join(code, { restore: { pass: a.pass, now: null } });
    assert.ok(r.ok);
    assert.equal(back.room.media.id, next);
    assert.ok((await back.ask('player:pause')).ok, 'still the host');
    await b.sees(x => !x.playing, 'the pause');
    assert.ok(c.clientId);
    one = await startServer(4132, env());
  });

  test('both copies restart: the room comes back, with the music where it should be', async () => {
    const { people: [a, b], code } = await crowd(2);
    await a.ask('song:add', { tracks: [fake(4), fake(1)], mode: 'now' });
    await b.sees(r => r.playing && r.queue.length === 1, 'music');
    const play = { ...a.room };
    await wait(500);
    await Promise.all([one.stop(), two.stop()]);
    [one, two] = await Promise.all([startServer(4132, env()), startServer(4133, env())]);
    const back = at(two, 'P2', b.clientId);
    assert.ok((await back.join(code)).ok);
    assert.equal(back.room.media.id, play.media.id);
    assert.equal(back.room.queue.length, 1);
    const now = Date.now(), drift = Math.abs(positionAt(back.room, now) - positionAt({ ...play }, now));
    assert.ok(back.room.playing && drift < 0.6, `the song carried on (${drift.toFixed(2)} s apart)`);
  });

  test('covers from someone’s phone reach people on the other copy', async () => {
    const { people: [a, b], code } = await crowd(2), art = `data:image/jpeg;base64,/9j/${'QUJD'.repeat(4000)}`;
    await a.ask('song:add', { track: { src: 'file', ref: 'c'.repeat(32), title: 'Mine', duration: 100, size: 5000, mime: 'audio/mpeg', art }, mode: 'now' });
    await b.sees(r => /^~[0-9a-f]{16}$/.test(r.media?.art), 'the song');
    const name = b.room.media.art;
    assert.equal((await b.ask('covers:get', { names: [name] })).covers[name], art);
    assert.equal((await at(two, 'Curious').ask('room:peek', { code })).now.art, art, 'and the invite page');
  });

  test('storage and both copies are lost at once: the first phone back brings the room, on whichever copy', { skip: own ? false : 'needs its own Redis' }, async () => {
    const { people, code } = await crowd(12), [a, b] = people;
    await a.ask('song:add', { tracks: [fake(4), fake(1), fake(2)], mode: 'now' });
    await b.sees(r => r.playing && r.queue.length === 2, 'music');
    const { name, media, queue, settings } = b.room, whole = { name, media, queue, settings, playing: true, position: 3 };
    redis.kill('SIGKILL');
    await Promise.all([one.stop(), two.stop()]);
    await startRedis();
    [one, two] = await Promise.all([startServer(4132, env()), startServer(4133, env())]);
    const back = people.map((p, i) => at(i % 2 ? two : one, p.name, p.clientId)), [a2, b2] = back;
    assert.equal((await b2.join(code, { restore: { pass: b.pass } })).reason, 'lost');
    const answers = await Promise.all(back.map((p, i) => p.join(code, { restore: { ...whole, pass: people[i].pass } }))); // everybody at the same moment
    assert.ok(answers.every(r => r.ok), JSON.stringify(answers.filter(r => !r.ok)));
    for (const p of back) await p.sees(r => r.users.length === 12 && r.users.find(u => u.name === 'P1').role === 'owner', 'everyone in one room, with its owner');
    assert.deepEqual(a2.room.queue.map(q => q.ref), ['fake1', 'fake2']);
    assert.ok((await a2.ask('player:pause')).ok);
    await b2.sees(r => !r.playing && r.media.ref === 'fake4', 'one room again, on both copies');
  });

  test('Redis itself goes down and comes back empty: people keep their music and their buttons', { skip: own ? false : 'needs its own Redis' }, async () => {
    const { people: [a, b, c] } = await crowd(4);
    await a.ask('song:add', { tracks: [fake(4), fake(1)], mode: 'now' });
    await b.sees(r => r.playing, 'music');
    redis.kill('SIGKILL');
    await wait(300);
    const t0 = Date.now();
    assert.ok((await a.ask('player:pause')).ok, 'the host can still pause');
    assert.ok(Date.now() - t0 < 3000, 'and quickly enough');
    await c.sees(r => !r.playing, 'the pause, on the same copy');
    await startRedis();
    await until(async () => (await fetch(`${one.base}/readyz`)).ok, { what: 'both copies to reach Redis again', timeout: 15000 });
    await a.ask('player:play');
    await a.ask('chat:send', { text: 'back?' });
    await b.sees(r => r.playing && r.at === a.room.at && r.media.id === a.room.media.id, 'the same music on the other copy', 8000);
    await b.sees(r => r.users.length === 4, 'everyone in the list again', 8000);
    await until(() => b.chat.some(m => m.text === 'back?'), { what: 'the message they missed' });
  });

  test('Redis is full, as the free one with its 25 MB will be some day: the oldest rooms go, and nobody in a room notices', { skip: own ? false : 'needs its own Redis' }, async t => {
    const three = await startServer(4134, env()); // nobody's on it yet, so it knows nothing about the others
    t.after(() => three.stop());
    const r = new Redis(url), limit = async (bytes, policy) => { await r.config('SET', 'maxmemory-policy', policy); await r.config('SET', 'maxmemory', bytes); };
    t.after(async () => { await limit(0, 'noeviction'); r.disconnect(); });
    await r.set('an old room', 'x'.repeat(20000));
    const room = await r.dumpBuffer('an old room');
    for (let i = 0; i < 200; i++) await r.restore(`jam4:{OLD${i}}:room`, 86400000, room, 'IDLETIME', 3600); // last used an hour ago
    const { people: [a, b, c], code } = await crowd(4), quickly = async answer => { const t0 = Date.now(), x = await answer; assert.ok(x.ok, x.error); assert.ok(Date.now() - t0 < 300, `${Date.now() - t0} ms`); return x; };
    await quickly(a.ask('song:add', { tracks: [fake(4), fake(1)], mode: 'now' }));
    await limit(Number(/used_memory:(\d+)/.exec(await r.info('memory'))[1]), 'volatile-lru'); // as in render.yaml
    const cover = i => `data:image/jpeg;base64,/9j/${`${i}`.padStart(4, 'A').repeat(7000)}`;
    for (let i = 0; i < 12; i++) {
      await quickly(b.ask('song:add', { track: { src: 'file', ref: `${i}`.padStart(32, 'd'), title: `Mine ${i}`, duration: 100, size: 5000, mime: 'audio/mpeg', art: cover(i) } }));
      await quickly([a, b, c][i % 3].ask('chat:send', { text: `full ${i}` }));
    }
    assert.ok(await r.exists(...Array.from({ length: 200 }, (_, i) => `jam4:{OLD${i}}:room`)) < 195, 'old rooms made place');
    // It may drop anything with an end date. A room that people are in is saved again, by the copy that has the newest version of it.
    for (const [i, gone] of [['room'], ['room', 'rev'], ['rev']].entries()) {
      await quickly([a, b, c][i].ask('chat:send', { text: `full ${12 + i}` }));
      await r.del(gone.map(k => `jam4:{${code}}:${k}`));
      await until(async () => await r.exists(`jam4:{${code}}:room`, `jam4:{${code}}:rev`) === 2, { what: `the room to be saved again, without its ${gone.join(' and ')}` });
    }
    await r.del(await r.keys('jam4:copy:*')); // the copies' signs of life: without them they aren't gone
    const late = at(three, 'Late'), first = at(one, 'First');
    for (const p of [late, first]) { await quickly(p.join(code)); assert.deepEqual([p.room.users.length, p.room.queue.length, p.chat.filter(m => /^full/.test(m.text)).length], [p === late ? 5 : 6, 13, 15]); }
    const { art } = first.room.queue.at(-1);
    assert.equal((await quickly(first.ask('covers:get', { names: [art] }))).covers[art], cover(11), 'with its cover');
    // And now there's nothing left that may go: Redis refuses to write anything.
    await limit(1, 'noeviction');
    assert.deepEqual([(await fetch(`${one.base}/readyz`)).status, (await fetch(`${one.base}/healthz`)).status], [503, 200], 'worth a message to the owner, but no reason to restart the server');
    await quickly(a.ask('player:pause')); await quickly(a.ask('chat:send', { text: 'not one byte left' }));
    for (const p of [b, c]) { await p.sees(x => !x.playing, 'the pause'); await until(() => p.chat.some(m => m.text === 'not one byte left'), { what: 'the message' }); }
    await limit(0, 'noeviction');
    await quickly(b.ask('chat:send', { text: 'place again' })); await quickly(a.ask('player:play'));
    await b.sees(x => x.playing, 'the music again');
    const back = at(two, 'Back');
    await quickly(back.join(code));
    assert.deepEqual([back.room.queue.length, ...back.chat.filter(m => !m.system).slice(-2).map(m => m.text)], [13, 'not one byte left', 'place again'], 'nothing was lost');
  });

  test('a room that was ended stays ended, even if storage couldn’t be told, or the other copy', { skip: own ? false : 'needs its own Redis' }, async () => {
    const pipes = new Set(), r = new Redis(url);
    let cut = false;
    const proxy = net.createServer(a => {
      if (cut) return a.destroy();
      const b = net.connect(PORT, '127.0.0.1');
      for (const [from, to] of [[a, b], [b, a]]) { pipes.add(from); from.on('data', d => to.write(d)).on('close', () => to.destroy()).on('error', () => {}); }
    });
    await new Promise(done => proxy.listen(4139, done));
    const far = await startServer(4140, { ...env(), REDIS_URL: 'redis://127.0.0.1:4139' });
    try {
      for (const [hosts, guests] of [[one, far], [far, one]]) {
        const host = at(hosts, 'Host'), guest = at(guests, 'Guest'), { code } = (await host.create()).state;
        let home = false;
        guest.socket.on('room:ended', () => { home = true; });
        assert.ok((await guest.join(code)).ok);
        cut = true;
        for (const p of pipes) p.destroy();
        await wait(100);
        assert.ok((await host.ask('room:end')).ok);
        assert.ok((await guest.ask('chat:send', { text: 'nobody told me' })).ok);
        assert.equal(home, false);
        cut = false;
        await until(() => home, { what: `the guest to be sent home (the host was on the copy ${hosts === far ? 'without' : 'with'} storage)` });
        for (const server of [one, two, far]) assert.equal((await at(server, 'Late').join(code)).reason, 'not_found');
        assert.equal(await r.exists(`jam4:{${code}}:room`), 0, 'and nothing of it is left');
      }
    } finally { r.disconnect(); await far.stop(); proxy.close(); }
  });

  test('the connection to Redis goes silent without closing: rooms carry on, and the copies find each other again', { skip: own ? false : 'needs its own Redis' }, async () => {
    // A network that swallows everything instead of saying no. What was connected then never gets another word.
    const pipes = new Set();
    let silent = false;
    const proxy = net.createServer(a => {
      const b = net.connect(PORT, '127.0.0.1'), pipe = { silent };
      pipes.add(pipe);
      for (const [from, to] of [[a, b], [b, a]]) from.on('data', d => pipe.silent || to.write(d)).on('close', () => to.destroy()).on('error', () => {});
    });
    await new Promise(r => proxy.listen(4136, r));
    const through = { ...env(), REDIS_URL: 'redis://127.0.0.1:4136' }, copies = await Promise.all([startServer(4137, through), startServer(4138, through)]);
    try {
      const a = at(copies[0], 'A'), b = at(copies[1], 'B'), took = async answer => { const t0 = Date.now(); return assert.ok((await answer).ok), Date.now() - t0; };
      assert.ok((await b.join((await a.create()).state.code)).ok);
      const { id } = await a.ask('chat:send', { text: 'soon deleted' });
      await until(() => b.chat.some(m => m.id === id), { what: 'a first message' });
      silent = true;
      for (const p of pipes) p.silent = true;
      assert.ok(await took(a.ask('chat:send', { text: 'one' })) < 4000, 'the first one waits a moment');
      assert.ok(await took(a.ask('chat:send', { text: 'two' })) < 300, 'after that nobody does');
      assert.equal((await fetch(`${copies[0].base}/readyz`)).status, 503);
      assert.ok((await a.ask('chat:delete', { id })).ok);
      for (let i = 1; i <= 5; i++) { assert.ok((await b.ask('chat:send', { text: `here ${i}` })).ok); await wait(500); } // long enough for B to become the host over there
      silent = false; // for new connections
      const all = ['one', 'two', ...[1, 2, 3, 4, 5].map(i => `here ${i}`)];
      for (const p of [a, b]) await until(() => all.every(x => p.chat.some(m => m.text === x)), { what: `${p.name} to have what was said on both copies`, timeout: 15000 });
      const c = at(copies[1], 'C');
      await c.join(a.room.code);
      assert.deepEqual(c.chat.filter(m => !m.system).map(m => m.text).sort(), all.sort(), 'all of it, and nothing that was deleted');
      await until(() => !b.chat.some(m => m.id === id), { what: 'the deleted message to go on the other copy' });
      assert.ok(await took(b.ask('chat:send', { text: 'three' })) < 300);
      await until(() => a.chat.some(m => m.text === 'three'), { what: 'an answer from there' });
    } finally { await Promise.all(copies.map(c => c.stop())); proxy.close(); }
  });
});

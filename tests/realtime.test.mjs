// The realtime server, tested the way browsers use it: a real server process and real sockets.
//   node --test tests/realtime.test.mjs            (add REDIS_TEST_URL to also test two server copies)
import http from 'node:http';
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { startFakeMusic, DURATIONS } from './fake-music.mjs';
import { person, startServer, until, wait } from './helpers.mjs';
import { HEARTS } from '../shared/looks.js';
import { positionAt } from '../shared/timeline.js';

const fake = i => ({ src: 'audius', ref: `fake${i}` });
/** A cover the way phones make them: a small picture, written as text. */
const picture = (n = 18000) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), crypto.randomBytes(Math.round(n * 0.75) - 3)]).toString('base64')}`; // it starts like a real one
const nameOf = art => `~${crypto.createHash('sha256').update(art).digest('hex').slice(0, 16)}`;
/** A song from somebody's own phone. */
const own = (i, art = '') => ({ src: 'file', ref: i.toString(16).padStart(32, '0'), title: `My song ${i}`, duration: 200, size: 5e6, mime: 'audio/mpeg', art });
/** How much reaches someone while `fn` runs, in KB. */
const heard = async (p, fn) => { let n = 0; const add = x => { n += x.data?.length || 0; }; p.socket.io.engine.on('packet', add); await fn(); await wait(150); p.socket.io.engine.off('packet', add); return n / 1024; };
let music, server, base;
const open = [];
const who = (name, id) => { const p = person(base, name, id); open.push(p); return p; };
before(async () => {
  music = await startFakeMusic(4111);
  server = await startServer(4112, { JAM_FAKE_MUSIC: music.url, METRICS_TOKEN: 'only-for-tests' });
  base = server.base;
});
after(async () => { open.forEach(p => p.close()); await server.stop(); music.close(); });

describe('rooms', () => {
  test('create, join, see each other', async () => {
    const a = who('Asha'), b = who('Bilal');
    const made = await a.create({ roomName: 'Terrace' });
    assert.match(made.state.code, /^[A-Z2-9]{6}$/);
    assert.ok((await b.join(made.state.code)).ok);
    await a.sees(r => r.users.length === 2, 'two people');
    assert.equal(a.room.users.find(u => u.name === 'Asha').role, 'owner');
    assert.equal(b.room.name, 'Terrace');
  });
  test('previews never leak private ids, and unknown codes say so', async () => {
    const a = who('Asha', 'secret-client-id'), c = who('Chris');
    const { state } = await a.create();
    const peek = await c.ask('room:peek', { code: state.code });
    assert.ok(peek.exists && peek.people === 1);
    assert.ok(!JSON.stringify([peek, state]).includes('secret-client-id'));
    assert.equal((await c.ask('room:peek', { code: 'ZZZZZZ' })).exists, false);
    assert.equal((await c.join('ZZZZZZ')).reason, 'not_found');
    assert.equal((await c.join('??')).reason, 'bad_code');
  });
  test('an invite shows the colours of up to four people inside, and nothing else about them', async () => {
    const crowd = ['Asha', 'Bilal', 'Chris', 'Dev', 'Esha'].map((n, i) => who(n, `lights-${i}`)), [a] = crowd;
    const { state } = await a.create({ face: '💗' });
    for (const p of crowd.slice(1)) assert.ok((await p.join(state.code)).ok);
    const peek = await who('Zoya').ask('room:peek', { code: state.code });
    assert.equal(peek.people, 5);
    assert.ok(Array.isArray(peek.lights) && peek.lights.length === 4 && peek.lights.every(l => HEARTS.includes(l)), JSON.stringify(peek.lights));
    assert.ok(peek.lights.includes('💗'), 'the colour somebody chose');
    assert.ok(!/Bilal|Chris|Dev|Esha|lights-/.test(JSON.stringify(peek)), 'no names of guests, no ids');
  });
  test('locked, full and banned rooms turn people away', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris');
    const { state } = await a.create();
    await a.ask('room:settings', { locked: true });
    assert.equal((await b.join(state.code)).reason, 'locked');
    await a.ask('room:settings', { locked: false, capacity: 2 });
    assert.ok((await b.join(state.code)).ok);
    assert.equal((await c.join(state.code)).reason, 'full');
    await a.ask('room:settings', { capacity: 10 });
    await a.ask('user:kick', { id: b.socket.id });
    assert.equal((await b.join(state.code)).reason, 'banned');
    const mod = await a.ask('room:moderation');
    assert.equal(mod.banned[0].name, 'Bilal');
    assert.ok(!JSON.stringify(mod).includes(b.clientId));
    await a.ask('user:unban', { pid: mod.banned[0].pid });
    assert.ok((await b.join(state.code)).ok);
  });
  test('only the owner can end a room', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    assert.equal((await b.ask('room:end')).ok, false);
    const ended = new Promise(r => b.socket.once('room:ended', r)), c = who('Chris'), d = who('Dev'), names = r => r.who.map(p => p.name).sort();
    // What the picture at the end is made of: the songs in the order they were heard, and everybody who was there.
    await a.ask('song:add', { tracks: [fake(2), fake(0)], mode: 'now' });
    await c.join(a.room.code, { face: '💚' }); await d.join(a.room.code);
    await a.ask('media:next');
    await a.sees(r => r.media?.ref === 'fake0' && r.users.length === 4, 'four people, the second song');
    await c.ask('room:leave');
    assert.deepEqual(names((await a.ask('room:recap')).recap), ['Asha', 'Bilal', 'Chris', 'Dev'], 'also who left early');
    assert.ok((await a.ask('user:kick', { id: d.socket.id })).ok);
    assert.deepEqual(names((await a.ask('room:recap')).recap), ['Asha', 'Bilal', 'Chris'], 'not somebody who was thrown out');
    assert.ok((await a.ask('room:end')).ok);
    const { recap } = await ended;
    assert.deepEqual(recap.played.map(s => s[0]), ['Marigold', 'Slow Rain'], 'everybody gets it, in the order the songs were heard');
    assert.deepEqual(names(recap), ['Asha', 'Bilal', 'Chris']);
    assert.ok(![a, b, c].some(p => JSON.stringify(recap).includes(p.clientId)), 'names and lights, nothing else');
    assert.equal((await ended).by, 'Asha');
    assert.equal((await b.join(state.code)).reason, 'not_found');
  });
  test('everybody has a light of their own, until somebody picks one that’s taken', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chen'), d = who('Divya'), other = who('Bilal'), face = p => a.room.users.find(u => u.id === p.socket.id)?.face, has = (p, f) => a.sees(r => r.users.find(u => u.id === p.socket.id)?.face === f, `${p.name} in ${f}`);
    const { state } = await a.create({ face: HEARTS[2] });
    await b.join(state.code, { face: HEARTS[2], any: true, clientId: 'bilal-light' }); await has(b, HEARTS[3]);
    await c.join(state.code, { face: HEARTS[2], any: true }); await has(c, HEARTS[4]);
    await d.join(state.code, { face: HEARTS[3] }); await has(d, HEARTS[3]); // (picked: that’s the one they get)
    await other.join(state.code, { face: HEARTS[0], any: true, clientId: 'bilal-light' }); await has(other, HEARTS[3]); // the same person, on their laptop
    assert.equal(face(b), HEARTS[3]);
    for (const p of [a, b, c, d, other]) p.close();
  });

  test('faces: one emoji, nothing else', async () => {
    const a = who('Asha');
    await a.create({ face: '🦊' });
    assert.equal(a.room.users[0].face, '🦊');
    await a.ask('me:update', { face: '<b>x</b>', name: 'Asha K' });
    await a.sees(r => r.users[0].name === 'Asha K' && r.users[0].face === '', 'the new name');
  });
});

describe('playback runs on the server', () => {
  test('everyone gets the same song, start time and trusted details', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    const r = await a.ask('song:add', { track: { ...fake(2), title: 'Fake title', url: 'https://evil.example/x.mp3' }, mode: 'now' });
    assert.ok(r.started);
    await b.sees(x => x.media?.ref === 'fake2' && x.playing, 'the song');
    assert.equal(b.room.media.title, 'Marigold');
    assert.ok(b.room.media.url.startsWith(music.url));
    await a.sees(x => x.media?.ref === 'fake2', 'the song');
    assert.equal(a.room.at, b.room.at);
  });
  test('where only hosts play: guests can’t control, hosts can: pause, play, seek', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('room:settings', { perms: { play: 'hosts' } });
    await a.ask('song:add', { track: fake(0), mode: 'now' });
    for (const ev of ['player:pause', 'player:play', 'media:next', 'media:prev']) assert.equal((await b.ask(ev)).ok, false, ev);
    assert.equal((await b.ask('player:seek', { position: 3 })).ok, false);
    await a.ask('player:seek', { position: 10 });
    await b.sees(r => r.position === 10 && r.playing, 'the seek');
    await a.ask('player:pause');
    await b.sees(r => !r.playing && r.position >= 9.9 && r.position < 11.5, 'the pause');
    await a.ask('player:play');
    await b.sees(r => r.playing, 'playing again');
  });
  test('the next song starts by itself with nobody’s phone driving it', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('room:settings', { autoplay: false });
    await a.ask('song:add', { track: fake(3), mode: 'now' });
    await b.ask('song:add', { track: fake(5) });
    await a.ask('player:seek', { position: DURATIONS[3] - 1.2 });
    const before = Date.now();
    await b.sees(r => r.media.ref === 'fake5' && r.playing, 'the next song', 4000);
    assert.ok(Date.now() - before < 2500);
    assert.ok(Math.abs(positionAt(b.room, Date.now())) < 1.5);
    assert.equal(b.room.queue.length, 0);
    assert.equal(b.room.history[0].ref, 'fake3');
    // and it stops when nothing is left
    await a.ask('player:seek', { position: DURATIONS[5] - 1 });
    await b.sees(r => !r.playing && r.media.ref === 'fake5', 'the end', 4000);
  });
  test('it keeps going when the host leaves', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('room:settings', { autoplay: false });
    await a.ask('song:add', { tracks: [fake(1), fake(4)], mode: 'now' });
    a.close();
    await b.sees(r => r.hostAway && r.playing, 'the host leaving');
    await b.ask('media:info', { id: b.room.media.id, duration: 999 }); // a guest can't cut or stretch a song alone… unless alone
    await wait(100);
    assert.equal(b.room.media.duration, DURATIONS[1]);
    assert.ok(b.room.playing);
  });
  test('autoplay picks are ready early, marked, and give way to people’s songs', async () => {
    const a = who('Asha');
    await a.create();
    await a.ask('song:add', { track: fake(0), mode: 'now' });
    await a.sees(r => r.auto.length >= 3 && r.auto.every(x => x.auto), 'autoplay picks');
    await a.ask('song:add', { track: fake(7) });
    await a.ask('media:next');
    await a.sees(r => r.media.ref === 'fake7', 'my song first');
    const pick = a.room.auto[0];
    await a.ask('queue:keep', { id: pick.id });
    await a.sees(r => r.queue[0]?.ref === pick.ref && !r.queue[0].auto && r.queue[0].by === 'Asha', 'the kept song');
    await a.ask('room:settings', { autoplay: false });
    await a.sees(r => r.auto.length === 0, 'no more autoplay');
  });
  test('repeat one and repeat all', async () => {
    const a = who('Asha');
    await a.create();
    await a.ask('room:settings', { repeat: 'one' });
    await a.ask('song:add', { tracks: [fake(0), fake(1)], mode: 'now' });
    await a.ask('player:seek', { position: DURATIONS[0] - 1 });
    await a.sees(r => r.position > 20, 'the seek');
    await a.sees(r => r.media.ref === 'fake0' && r.position === 0 && r.playing, 'the same song again', 4000);
    await a.ask('room:settings', { repeat: 'all' });
    await a.ask('media:next');
    await a.sees(r => r.media.ref === 'fake1' && r.queue[0]?.ref === 'fake0', 'the first song going to the back');
  });
  test('live radio has no end, and seeking it does nothing', async () => {
    const a = who('Asha');
    await a.create();
    await a.ask('song:add', { track: { src: 'radio', ref: 'fakefakefakefakefake-0' }, mode: 'now' });
    await a.sees(r => r.media?.live && r.playing, 'radio');
    assert.equal((await a.ask('player:seek', { position: 5 })).ok, false);
    assert.equal(a.room.auto.length, 0);
  });
  test('songs that fail for most of the room are skipped; one phone’s trouble isn’t everyone’s', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris');
    const { state } = await a.create();
    await b.join(state.code); await c.join(state.code);
    await a.ask('song:add', { tracks: [fake(0), fake(1)], mode: 'now' });
    await b.sees(r => r.media?.ref === 'fake0', 'the song');
    const { id } = b.room.media;
    await b.ask('media:failed', { id });
    await wait(150);
    assert.equal(b.room.media.ref, 'fake0');
    await c.ask('media:failed', { id });
    await b.sees(r => r.media.ref === 'fake1', 'the skip');
  });
  test('a song from a phone that didn’t reach everybody: the phones without it are named, and nothing fails in silence', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris'), said = [];
    const { state } = await a.create();
    await a.ask('room:settings', { autoplay: false, repeat: 'all' });
    await b.join(state.code); await c.join(state.code);
    a.socket.on('player:by', x => said.push([x.did, x.text]));
    await b.ask('song:add', { tracks: [own(1), own(2), own(3), own(4)], mode: 'now' });
    b.socket.emit('file:have', { ids: [1, 2, 3, 4].map(i => own(i).ref) });
    await a.sees(r => r.media?.title === 'My song 1' && r.queue.length === 3, 'songs from Bilal’s phone');
    const on = () => a.room.media.title, fails = (...people) => Promise.all(people.map(p => p.ask('media:failed', { id: a.room.media.id })));
    // One phone is without it: everybody can see whose, and the others keep the song.
    c.socket.emit('presence:status', { status: 'missing' });
    await a.sees(r => r.users.find(u => u.name === 'Chris').status === 'missing', 'whose phone it is');
    await fails(c); await wait(150);
    assert.equal(on(), 'My song 1');
    // Two of three: it's skipped, and the reason has their names.
    await fails(a);
    await a.sees(r => r.media?.title === 'My song 2', 'the next one');
    await until(() => said.length);
    assert.deepEqual(said, [['skipped', 'Asha’s and Chris’s phones don’t have “My song 1”, so it was skipped']]);
    assert.ok(a.room.queue.some(q => q.title === 'My song 1'), 'the list repeats, and Bilal still has the song');
    // He goes, and his songs with him: one sentence for all of them, not one silence after the other. What Asha added plays on.
    await a.ask('song:add', { track: fake(2) });
    b.close();
    await a.sees(r => r.users.length === 2, 'Bilal gone', 20000);
    await fails(a, c);
    await a.sees(r => r.media?.ref === 'fake2' && r.playing, 'a song that can play');
    await until(() => said.length > 1);
    assert.deepEqual(said[1], ['skipped', '“My song 2” and 3 more songs aren’t on any phone here, so they were skipped']);
    assert.deepEqual(a.room.queue, [], 'and they don’t come round again');
    assert.ok(a.chat.some(m => m.system && m.text === said[1][1]), 'the chat says it too');
  });
  test('friends control the music too, until the host says otherwise', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    const heardA = [], heardB = [];
    a.socket.on('player:by', x => heardA.push(`${x.name} ${x.did}`)); b.socket.on('player:by', x => heardB.push(`${x.name} ${x.did}`));
    assert.ok((await b.ask('song:add', { tracks: [fake(0), fake(1), fake(2)], mode: 'now' })).started);
    await a.sees(r => r.media?.ref === 'fake0' && r.playing, 'a friend’s song, right away');
    assert.ok((await b.ask('player:pause')).ok); await a.sees(r => !r.playing, 'the pause');
    assert.ok((await b.ask('player:play')).ok); await a.sees(r => r.playing, 'playing');
    assert.ok((await b.ask('player:seek', { position: 9 })).ok); await a.sees(r => r.position >= 9, 'the jump');
    assert.ok((await b.ask('media:next')).ok); await a.sees(r => r.media.ref === 'fake1', 'the next song');
    assert.ok((await b.ask('media:prev')).ok); await a.sees(r => r.media.ref === 'fake0', 'the one before');
    assert.ok((await b.ask('queue:play', { id: a.room.queue.find(q => q.ref === 'fake2').id })).ok); await a.sees(r => r.media.ref === 'fake2', 'the picked one');
    assert.deepEqual([heardA, heardB], [['Bilal pause', 'Bilal next'], []], 'the others hear who it was');
    // What only a host may do stays that way.
    for (const [event, p] of [['room:settings', { locked: true }], ['queue:clear', {}], ['user:kick', { id: a.socket.id }], ['user:role', { id: b.socket.id, role: 'cohost' }]]) assert.equal((await b.ask(event, p)).ok, false, event);
    // The host switches it off: a vote again, and a song goes into the queue.
    await a.ask('room:settings', { perms: { play: 'hosts' } });
    await b.sees(r => r.settings.perms.play === 'hosts', 'the rule');
    for (const [event, p] of [['player:pause'], ['player:play'], ['player:seek', { position: 1 }], ['media:next'], ['media:prev'], ['queue:play', { id: 1 }], ['queue:pin', { id: 1 }]]) assert.equal((await b.ask(event, p)).error, 'Only the host can play, pause or change songs in this room.', event);
    assert.equal((await b.ask('song:add', { track: fake(5), mode: 'now' })).started, false);
    assert.ok((await a.ask('player:pause')).ok);
  });
  test('where strangers can walk in, the host keeps the music', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('song:add', { track: fake(0), mode: 'now' });
    await a.ask('room:settings', { public: true });
    await b.sees(r => r.settings.public && ['play', 'reorder', 'games'].every(k => r.settings.perms[k] === 'hosts') && r.settings.perms.add === 'everyone', 'the rules of an open room');
    assert.equal((await b.ask('player:pause')).ok, false);
    await a.ask('room:settings', { public: true, perms: { play: 'everyone' } }); // the host may still want it
    assert.ok((await b.ask('player:pause')).ok);
  });
  test('a room where songs are approved first can’t be got round with “play now”', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('song:add', { track: fake(0), mode: 'now' });
    await a.ask('room:settings', { approval: true });
    for (const mode of ['now', 'next']) assert.equal((await b.ask('song:add', { track: fake(mode === 'now' ? 1 : 2), mode })).pending, true);
    await a.sees(r => r.pending.length === 2 && r.media.ref === 'fake0', 'both waiting');
  });
  test('vote to skip needs half the room', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris'), d = who('Dev');
    const { state } = await a.create();
    for (const p of [b, c, d]) await p.join(state.code);
    await a.ask('song:add', { tracks: [fake(0), fake(1)], mode: 'now' });
    assert.equal((await b.ask('media:voteSkip')).voted, true);
    await b.sees(r => r.skip.votes === 1 && r.skip.needed === 2, 'one vote');
    await c.ask('media:voteSkip');
    await b.sees(r => r.media.ref === 'fake1', 'the skip');
  });
  test('a room everyone dropped out of picks up where it was', async () => {
    const a = who('Asha', 'keep-a');
    const { state } = await a.create();
    await a.ask('song:add', { track: fake(4), mode: 'now' });
    await a.sees(r => r.playing, 'playing');
    const { at } = a.room;
    a.close();
    await wait(600);
    const a2 = who('Asha', 'keep-a');
    assert.ok((await a2.join(state.code)).ok);
    assert.equal(a2.room.playing, true);
    assert.equal(a2.room.at, at); // the clock never stopped
  });
  test('losing signal for a moment isn’t leaving: no goodbye, no double, voice slot freed', async () => {
    const a = who('Asha'), b = who('Bilal', 'keep-b');
    const { state } = await a.create();
    await b.join(state.code);
    assert.ok((await b.ask('voice:join')).ok);
    const old = b.socket.id, closed = new Promise(r => a.socket.on('user:left', x => x.id === old && r()));
    b.socket.io.engine.close(); // the train goes into a tunnel
    await a.sees(r => r.users.find(u => u.name === 'Bilal')?.status === 'offline', 'Bilal shown as reconnecting');
    const b2 = who('Bilal', 'keep-b');
    assert.ok((await b2.join(state.code)).ok);
    await a.sees(r => r.users.length === 2 && r.users.every(u => u.status === 'listening') && r.voice.length === 0, 'Bilal back, once');
    await closed; // so voice and screen links to the old connection are closed
    await wait(700); // longer than the wait for lost people
    assert.ok(!a.chat.some(m => m.text === 'Bilal left'), 'nobody was told he left');
    assert.equal(a.chat.filter(m => m.text === 'Bilal joined').length, 1);
    assert.equal(a.room.users.length, 2);
    b2.close();
    await until(() => a.chat.some(m => m.text === 'Bilal left'), { what: 'the goodbye once he’s really gone' });
    await a.sees(r => r.users.length === 1, 'an updated list');
  });
  test('after a restart without storage, people bring their room back, with genuine roles only', async () => {
    const env = { JAM_FAKE_MUSIC: music.url, SESSION_SECRET: 'test-secret-that-survives-the-restart' };
    let other = await startServer(4113, env);
    try {
      const a = person(other.base, 'Asha', 're-a'), b = person(other.base, 'Bilal', 're-b');
      const { state: { code }, pass: passA } = await a.create();
      const { pass: passB } = await b.join(code);
      a.close(); b.close();
      await other.stop();
      other = await startServer(4113, env);
      const song = i => ({ src: 'audius', ref: `fake${i}`, type: 'audio', url: `${music.url}/tone-${i}.mp3`, title: `T${i}`, author: 'x', duration: DURATIONS[i], id: 100 + i });
      const restore = { name: 'Terrace', playing: true, position: 7, media: song(0), queue: [song(1)], settings: { repeat: 'all' } };
      const stranger = person(other.base, 'Mallory', 're-x');
      assert.equal((await stranger.join(code, { restore: { ...restore, pass: passA } })).reason, 'not_found'); // someone else's pass
      const b2 = person(other.base, 'Bilal', 're-b'); // the guest is back first
      assert.ok((await b2.join(code, { restore: { ...restore, pass: passB } })).ok);
      assert.equal(b2.room.name, 'Terrace');
      assert.equal(b2.room.queue[0].ref, 'fake1');
      assert.ok(b2.room.playing && b2.room.position >= 7);
      assert.equal(b2.room.users.find(u => u.name === 'Bilal').role, 'member');
      const a2 = person(other.base, 'Asha', 're-a');
      assert.ok((await a2.join(code, { restore: { ...restore, pass: passA } })).ok);
      await b2.sees(r => r.users.find(u => u.name === 'Asha')?.role === 'owner' && r.hostName === 'Asha', 'the host being host again');
      for (const p of [stranger, a2, b2]) p.close();
    } finally { await other.stop(); }
  });
  test('a server that lost the room asks for it; locked stays locked, ended stays ended, lost covers come from the phones', async () => {
    const env = { JAM_FAKE_MUSIC: music.url, SESSION_SECRET: 'test-secret-that-survives-the-restart' };
    let other = await startServer(4113, env);
    try {
      const at = (name, id) => person(other.base, name, id), a = at('Asha', 'lo-a'), b = at('Bilal', 'lo-b'), art = picture();
      const { state: { code }, pass: passA } = await a.create();
      const { pass: passB } = await b.join(code);
      await a.ask('song:add', { track: own(1, art), mode: 'now' });
      const newPass = new Promise(r => { b.socket.once('pass', r); }); // (it can come before the answer to who asked)
      await a.ask('user:role', { id: b.socket.id, role: 'cohost' });
      const { pass: asCohost } = await newPass;
      const { media, queue } = a.room, restore = { name: 'Terrace', playing: true, position: 7, media, queue, settings: { locked: true } };
      assert.equal(media.art, nameOf(art));
      a.close(); b.close();
      await other.stop();
      other = await startServer(4113, env);
      const b2 = at('Bilal', 'lo-b'), a2 = at('Asha', 'lo-a'), stranger = at('Mallory', 'lo-x');
      assert.equal((await b2.join(code, { restore: { pass: asCohost } })).reason, 'lost', '“tell me about it”');
      assert.ok((await b2.join(code, { restore: { ...restore, pass: asCohost } })).ok);
      assert.equal(b2.room.users[0].role, 'cohost');
      assert.equal((await stranger.join(code, { restore: { ...restore, pass: passA } })).reason, 'locked');
      assert.ok((await a2.join(code, { restore: { pass: passA } })).ok, 'the door is open for whoever was in');
      // The picture is gone, but Asha's phone still has it.
      a2.socket.on('covers:wanted', ({ names }) => { if (names.includes(nameOf(art))) a2.ask('covers:put', { covers: [art] }); });
      const ask = again => b2.ask('covers:get', { names: [media.art], again: again ? [media.art] : [] });
      assert.deepEqual((await ask(false)).covers, {});
      await until(async () => (await ask(true)).covers[media.art] === art, { what: 'the cover from Asha’s phone' });
      // What a host decides now counts more than an old pass.
      await a2.ask('user:role', { id: b2.socket.id, role: 'member' });
      await b2.sees(r => r.users.find(u => u.name === 'Bilal')?.role === 'member', 'the new role');
      const b3 = at('Bilal', 'lo-b');
      assert.ok((await b3.join(code, { restore: { ...restore, pass: asCohost } })).ok);
      assert.equal(b3.room.users.find(u => u.id === b3.socket.id).role, 'member');
      assert.ok((await a2.ask('room:end')).ok);
      await wait(100);
      assert.equal((await at('Bilal', 'lo-b').join(code, { restore: { ...restore, pass: passB } })).reason, 'not_found', 'nobody brings back what the host ended');
      for (const p of [a2, b2, b3, stranger]) p.close();
    } finally { await other.stop(); }
  });
});

describe('big rooms, small messages', () => {
  /** A room with 100 songs from somebody's phone, covers and all. */
  const full = async (...others) => {
    const a = who('Asha'), { state: { code } } = await a.create();
    await a.ask('room:settings', { autoplay: false });
    for (let i = 0; i < 100; i += 20) assert.ok((await a.ask('song:add', { tracks: Array.from({ length: 20 }, (_, n) => own(i + n, picture())) })).ok);
    for (const p of others) assert.ok((await p.join(code)).ok);
    await a.sees(r => r.queue.length === 99 && r.users.length === others.length + 1, 'the whole queue');
    return { a, code };
  };
  test('one vote is a small message, and everyone still sees the whole queue, with an older app too', async () => {
    const b = who('Bilal'), { a, code } = await full(b);
    let song = a.room.queue[60];
    const kb = await heard(b, () => a.ask('queue:vote', { id: song.id }));
    assert.ok(kb < 5, `${kb.toFixed(1)} KB for one vote`);
    await b.sees(r => r.queue[0].id === song.id && r.queue[0].votes === 1, 'the vote');
    assert.deepEqual(b.room.queue, a.room.queue);
    const old = person(base, 'Olga', undefined, { packed: false }); // her page has been open since before parcels
    open.push(old);
    assert.ok((await old.join(code)).ok);
    song = a.room.queue[60];
    await b.ask('queue:vote', { id: song.id });
    for (const p of [a, b, old]) await p.sees(r => r.queue[1].id === song.id && r.users.length === 3, 'the second vote');
    assert.equal(old.known.size, 0, 'nothing was packed for her');
    assert.deepEqual(old.room.queue, b.room.queue);
    old.close();
    await a.sees(r => r.users.length === 2, 'Olga gone');
    await a.ask('queue:remove', { id: song.id });
    await b.sees(r => r.queue.length === 98, 'packed again');
    assert.equal(b.missed, 0);
  });
  test('whoever missed something notices and catches up; coming back costs only what’s new', async () => {
    const b = who('Bilal'), { a, code } = await full(b);
    b.known.clear(); // as if messages got lost
    await a.ask('queue:remove', { id: a.room.queue[5].id });
    await b.sees(r => r.queue.length === 98, 'the queue after all');
    assert.equal(b.missed, 1);
    assert.deepEqual(b.room.queue, a.room.queue);
    b.close();
    await a.ask('queue:vote', { id: a.room.queue[40].id });
    const talkers = Array.from({ length: 14 }, (_, i) => who(`T${i}`));
    for (const p of talkers) assert.ok((await p.join(code)).ok);
    let read;
    for (let i = 0; i < 140; i++) { const { id } = await talkers[i % 14].ask('chat:send', { text: `message ${i}, about as long as people write` }); if (i === 134) read = id; }
    const back = who('Bilal', b.clientId);
    back.known = b.known;
    const kb = await heard(back, () => back.join(code, { restore: { pass: b.pass, seen: read, known: [...b.known.keys()] } }));
    assert.ok(kb < 14, `${kb.toFixed(1)} KB to come back`);
    assert.ok(back.chat.length < 25 && back.chat.some(m => m.id === read) && back.chat.some(m => m.text.startsWith('message 139')), `the messages he missed, not all (${back.chat.length})`);
    assert.deepEqual(back.room.queue, a.room.queue);
    assert.equal(back.missed, 0);
  });
  test('covers from phones: kept once, fetched when needed, by people in the room', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris'), art = picture(), later = picture();
    const { state: { code } } = await a.create();
    await b.join(code);
    await a.ask('song:add', { track: own(1, art), mode: 'now' }); // an older app sends the picture along
    await b.sees(r => r.media?.art === nameOf(art) && r.media.artBig === nameOf(art), 'the song');
    const get = async (...names) => (await b.ask('covers:get', { names })).covers;
    assert.deepEqual(await get(nameOf(art), nameOf(later), 'nonsense', 5, { a: 1 }), { [nameOf(art)]: art });
    await a.ask('song:add', { track: own(2, nameOf(later)) }); // a newer one names it and sends it after
    await a.ask('covers:put', { covers: [later, 'javascript:alert(1)', picture(40000), 7] });
    await b.sees(r => r.queue[0]?.art === nameOf(later), 'the second song');
    assert.deepEqual(await get(nameOf(later)), { [nameOf(later)]: later });
    assert.equal((await c.ask('room:peek', { code })).now.art, art, 'an invite shows the picture itself');
    assert.equal((await c.ask('covers:get', { names: [nameOf(art)] })).reason, 'no_room');
    await a.ask('room:settings', { perms: { add: 'hosts' } });
    assert.equal((await b.ask('covers:put', { covers: [picture()] })).ok, false, 'only from people who may add songs');
  });
  test('covers can’t fill the server: old ones make way, and songs work without', async () => {
    const a = who('Asha');
    await a.create();
    await a.ask('room:settings', { autoplay: false });
    const arts = Array.from({ length: 80 }, () => picture(29000)), has = async i => !!(await a.ask('covers:get', { names: [nameOf(arts[i])] })).covers[nameOf(arts[i])];
    for (let i = 0; i < 80; i += 20) assert.ok((await a.ask('song:add', { tracks: arts.slice(i, i + 20).map((x, n) => own(i + n, x)) })).ok); // 2.3 MB of pictures
    await a.sees(r => r.queue.length === 79, 'all songs');
    assert.deepEqual([await has(0), await has(50), await has(79)], [true, true, false]);
    await a.ask('queue:clear');
    const fresh = picture(29000);
    await a.ask('song:add', { tracks: Array.from({ length: 12 }, (_, i) => own(200 + i, i ? picture(29000) : fresh)) });
    assert.equal((await a.ask('covers:get', { names: [nameOf(fresh)] })).covers[nameOf(fresh)], fresh);
    assert.deepEqual([await has(0), await has(50)], [true, false], 'the one that’s playing stays, the cleared ones are gone');
  });
});

describe('the queue', () => {
  test('duplicates, play next, votes, reorder, remove, clear', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('room:settings', { perms: { play: 'hosts', reorder: 'hosts' } });
    await a.ask('song:add', { track: fake(0), mode: 'now' });
    await b.ask('song:add', { track: fake(1) });
    assert.equal((await b.ask('song:add', { track: fake(1) })).duplicate, true);
    await b.ask('song:add', { track: fake(2) });
    await a.ask('song:add', { track: fake(3), mode: 'next' });
    await a.sees(r => r.queue.map(q => q.ref).join() === 'fake3,fake1,fake2' && r.queue[0].pinned, 'play next on top');
    await b.sees(r => r.queue.length === 3, 'the same queue');
    await b.ask('queue:vote', { id: b.room.queue[2].id });
    for (const p of [a, b]) await p.sees(r => r.queue.map(q => q.ref).join() === 'fake3,fake2,fake1', 'votes');
    assert.equal((await b.ask('queue:move', { id: b.room.queue[2].id, to: 0 })).ok, false);
    assert.equal((await b.ask('song:add', { track: fake(5), mode: 'now' })).started, false);
    await a.sees(r => r.queue.length === 4, 'the added song');
    await a.ask('queue:move', { id: a.room.queue[2].id, to: 0 });
    await a.sees(r => r.queue[0].ref === 'fake1', 'the move');
    assert.equal((await b.ask('queue:remove', { id: a.room.queue.find(q => q.ref === 'fake3').id })).ok, false);
    assert.ok((await b.ask('queue:remove', { id: a.room.queue.find(q => q.ref === 'fake5').id })).ok);
    assert.equal((await b.ask('queue:clear')).ok, false);
    await a.ask('queue:clear');
    await b.sees(r => r.queue.length === 0, 'an empty queue');
  });
  test('take turns mixes everyone’s songs', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('room:settings', { turns: true });
    await a.ask('song:add', { tracks: [fake(0), fake(1), fake(2), fake(3)], mode: 'now' });
    await b.ask('song:add', { tracks: [fake(4), fake(5)] });
    await a.sees(r => r.queue.map(q => q.ref).join() === 'fake4,fake1,fake5,fake2,fake3', 'turns');
  });
  test('approval: guests’ songs wait for a host', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('room:settings', { approval: true });
    assert.equal((await b.ask('song:add', { track: fake(1) })).pending, true);
    await a.sees(r => r.pending.length === 1, 'a waiting song');
    assert.equal((await b.ask('queue:approve', { all: true })).ok, false);
    await a.ask('queue:approve', { id: a.room.pending[0].id });
    await b.sees(r => r.media?.ref === 'fake1' && !r.pending.length, 'the approved song');
  });
  test('locked-phone rooms refuse YouTube; public rooms refuse personal files', async () => {
    const a = who('Asha');
    await a.create();
    await a.ask('room:settings', { source: 'audio' });
    assert.equal((await a.ask('song:add', { track: { src: 'youtube', ref: 'FAKEVIDEO00' } })).reason, 'pocket');
    // Turned on while videos are on and waiting: they go, and something that plays with the phone locked takes over.
    await a.ask('room:settings', { source: 'any', autoplay: false });
    await a.ask('song:add', { tracks: [{ src: 'youtube', ref: 'FAKEVIDEO00' }, { src: 'youtube', ref: 'FAKEVIDEO01' }, fake(5)], mode: 'now' });
    await a.sees(r => r.media?.src === 'youtube' && r.queue.length === 2, 'the videos');
    assert.equal((await a.ask('room:settings', { source: 'audio' })).gone, 1);
    await a.sees(r => r.media?.ref === 'fake5' && r.playing && !r.queue.length, 'the song that waited');
    assert.equal((await a.ask('media:prev')).ok, false, 'the way back leads to no video either');
    await a.ask('room:settings', { source: 'any' });
    await a.ask('song:add', { track: { src: 'youtube', ref: 'FAKEVIDEO02' }, mode: 'now' });
    await a.ask('room:settings', { source: 'audio' });
    await a.sees(r => r.media?.src === 'audius' && r.playing, 'nothing waited, so the room finds one');
    await a.ask('room:settings', { source: 'any' });
    await a.ask('song:add', { track: { src: 'youtube', ref: 'FAKEVIDEO02' }, mode: 'now' });
    await a.ask('player:pause');
    await a.ask('room:settings', { source: 'audio' });
    await wait(400);
    assert.equal(a.room.playing, false, 'what somebody paused stays paused');
    assert.ok((await a.ask('song:add', { track: fake(1) })).ok);
    const file = { src: 'file', ref: 'a'.repeat(32), title: 'Mine', duration: 100, size: 5000, mime: 'audio/mpeg', art: '' };
    assert.ok((await a.ask('song:add', { track: file })).ok);
    await a.ask('room:settings', { public: true });
    assert.equal((await a.ask('song:add', { track: { ...file, ref: 'b'.repeat(32) } })).ok, false);
    assert.equal((await a.ask('song:add', { track: { ...file, ref: 'nope' } })).ok, false);
  });
  test('YouTube links work without a key, other services explain themselves', async () => {
    const a = who('Asha');
    await a.create();
    const r = await a.ask('song:add', { url: 'https://youtu.be/FAKEVIDEO01' });
    assert.ok(r.ok);
    await a.sees(x => x.media?.videoId === 'FAKEVIDEO01' && x.media.bg === false, 'the video');
    assert.equal((await a.ask('song:add', { url: 'https://music.apple.com/x' })).ok, false);
    assert.equal((await a.ask('song:add', { url: 'hello' })).ok, false);
  });
});

describe('nobody walks into silence', () => {
  const codeOf = async p => (await p.create()).state.code;
  test('a room that’s started begins with a song; an app from before this decides for itself', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris'), d = who('Dev'), old = who('Olga');
    await old.create();
    await a.create({ opening: true });
    await a.sees(r => r.media?.ref === 'fake0' && r.playing && r.media.auto && !r.media.by, 'what’s popular');
    await b.create({ opening: true, song: fake(4) });
    await b.sees(r => r.media?.ref === 'fake4' && r.media.by === 'Bilal' && !r.media.auto, 'a song they like');
    await c.create({ opening: true, song: fake(99) });
    await c.sees(r => r.media?.ref === 'fake0', 'another one, when theirs is gone');
    await d.create({ opening: true, source: 'audio', song: { src: 'youtube', ref: 'FAKEVIDEO00' } });
    await d.sees(r => r.media?.ref === 'fake0', 'no video in a Pocket room');
    assert.equal(old.room.media, null);
  });
  test('a friend hears the song in the link when nothing is on; music that’s on is never cut', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris'), d = who('Dev'), e = who('Esha'), code = await codeOf(a);
    await b.join(code, { opening: true, song: fake(6) });
    for (const p of [a, b]) await p.sees(r => r.media?.ref === 'fake6' && r.playing, 'the song in the link');
    await c.join(code, { opening: true, song: fake(6) });
    await d.join(code, { opening: true, song: fake(7) });
    await a.sees(r => r.queue.length === 1 && r.queue[0].ref === 'fake7' && r.queue[0].by === 'Dev', 'another one waits its turn');
    await d.ask('room:leave');
    await d.join(code, { opening: true, song: fake(8) });
    await a.ask('player:pause');
    await e.join(code, { opening: true });
    await wait(400);
    assert.deepEqual([a.room.media.ref, a.room.playing, a.room.queue.map(q => q.ref).join()], ['fake6', false, 'fake7'], 'one song from each, and what somebody paused stays paused');
  });
  test('without a song in the link the last one comes again', async () => {
    const a = who('Asha'), b = who('Bilal'), code = await codeOf(a);
    await a.ask('room:settings', { autoplay: false });
    await a.ask('song:add', { track: fake(3), mode: 'now' });
    await a.ask('player:seek', { position: DURATIONS[3] - 1 });
    await a.sees(r => !r.playing && r.media, 'the end', 5000);
    const { id } = a.room.media;
    await b.join(code, { opening: true });
    await b.sees(r => r.media.ref === 'fake3' && r.playing && r.media.id !== id, 'the same song from the start');
  });
  test('where only hosts add songs, a link can’t bring a new one; a party waits for its time', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris'), code = await codeOf(a);
    await a.ask('room:settings', { perms: { add: 'hosts' } });
    await b.join(code, { opening: true, song: fake(6) });
    await a.sees(r => r.media?.ref === 'fake0', 'the room’s own choice');
    await c.create({ opening: true, song: fake(6), plan: { at: Date.now() + 3600e3, tz: 'Asia/Kolkata' } });
    await wait(400);
    assert.equal(c.room.media, null);
  });
  test('nobody is talked over: while somebody is on air no song starts because a friend walks in', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris'), code = await codeOf(a);
    assert.ok((await a.ask('show:start')).ok);
    await b.join(code, { opening: true, song: fake(6) });
    await b.sees(r => r.show, 'somebody on air');
    await a.sees(r => r.queue.length === 1, 'the song in the link waits');
    await wait(400);
    assert.equal(b.room.media, null);
    await a.ask('show:end');
    for (const p of [a, b]) await p.sees(r => r.media?.ref === 'fake6' && r.playing && !r.queue.length, 'and begins when the show is over');
    await c.join(code, { opening: true, song: fake(7) });
    await a.sees(r => r.media.ref === 'fake6' && r.queue[0]?.ref === 'fake7', 'the next one waits for this one');
  });
  test('a song that waits while nothing is on begins as soon as somebody walks in', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris'), code = await codeOf(a);
    await a.ask('screen:start');
    await b.join(code, { opening: true, song: fake(6) });
    await a.sees(r => r.queue.length === 1, 'the song in the link waits');
    a.socket.emit('screen:stop');
    await a.sees(r => !r.sharerId, 'no screen any more');
    await c.join(code, { opening: true, song: fake(7) });
    for (const p of [a, b, c]) await p.sees(r => r.media?.ref === 'fake6' && r.playing && r.queue[0]?.ref === 'fake7', 'the first one plays, theirs is next');
  });
});

describe('a wrong match can be swapped', () => {
  const want = { title: 'Tum Hi Ho', author: 'Arijit Singh' };
  test('while it waits: same place, same votes, same name', async () => {
    const a = who('Asha'), b = who('Bilal');
    await b.join((await a.create()).state.code);
    await a.ask('room:settings', { perms: { play: 'hosts' } });
    await a.ask('song:add', { track: fake(0), mode: 'now' });
    await b.ask('song:add', { tracks: [{ ...fake(1), want }, fake(2)] });
    await a.ask('song:add', { track: { ...fake(3), want } });
    await b.sees(r => r.queue.length === 3, 'the songs');
    assert.deepEqual(b.room.queue.map(q => q.want), [want, undefined, want], 'what was looked for');
    await a.ask('queue:vote', { id: b.room.queue[0].id });
    await b.sees(r => r.queue[0].votes === 1, 'the vote');
    assert.ok((await b.ask('queue:swap', { id: b.room.queue[0].id, track: fake(5) })).ok);
    await a.sees(r => r.queue[0].ref === 'fake5', 'the other song');
    assert.deepEqual([a.room.queue[0].by, a.room.queue[0].votes, a.room.queue[0].want, a.room.queue[1].ref], ['Bilal', 1, want, 'fake2']);
    assert.equal((await b.ask('queue:swap', { id: a.room.queue[2].id, track: fake(6) })).ok, false, 'not somebody else’s, where only hosts choose');
    assert.equal((await b.ask('queue:swap', { id: a.room.queue[0].id, track: fake(99) })).ok, false);
    assert.equal((await b.ask('queue:swap', { id: 1, track: fake(6) })).ok, false);
  });
  test('while it plays: everybody hears the other one, and the wrong one was never on', async () => {
    const a = who('Asha'), b = who('Bilal');
    await b.join((await a.create()).state.code);
    await b.ask('song:add', { track: { ...fake(1), want }, mode: 'now' });
    await a.sees(r => r.media?.ref === 'fake1' && r.media.want?.title === want.title, 'the wrong song');
    await a.ask('room:settings', { source: 'audio' });
    assert.equal((await a.ask('queue:swap', { id: a.room.media.id, track: { src: 'youtube', ref: 'FAKEVIDEO01' } })).reason, 'pocket');
    assert.ok((await a.ask('queue:swap', { id: a.room.media.id, track: fake(5) })).started);
    await b.sees(r => r.media?.ref === 'fake5' && r.playing && r.media.by === 'Bilal' && r.media.want.title === want.title, 'the right one');
    const { recap } = await a.ask('room:recap');
    assert.deepEqual([recap.played.map(s => s[0]), recap.songs, recap.topDj], [['Chai at Four'], 1, 'Bilal']);
    assert.ok(!b.room.history.some(h => h.ref === 'fake1'));
  });
});

describe('chat and people', () => {
  test('messages, replies, reactions and deleting', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    const sent = await a.ask('chat:send', { text: 'hello\n\n\n\nthere', cid: 'c1' });
    const got = await until(() => b.chat.find(m => m.cid === 'c1'));
    assert.equal(got.text, 'hello\n\nthere');
    await b.ask('chat:send', { text: 'hi!', replyTo: sent.id, cid: 'c2' });
    assert.equal((await until(() => a.chat.find(m => m.cid === 'c2'))).replyTo.name, 'Asha');
    const upd = new Promise(r => a.socket.once('chat:update', r));
    await b.ask('chat:react', { id: sent.id, emoji: '❤️' });
    assert.equal((await upd).reactions['❤️'].length, 1);
    assert.equal((await b.ask('chat:delete', { id: sent.id })).ok, false);
    assert.ok((await a.ask('chat:delete', { id: sent.id })).ok);
  });
  test('muting and "only hosts can chat" are enforced by the server', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('room:settings', { perms: { chat: 'hosts' } });
    assert.equal((await b.ask('chat:send', { text: 'x' })).ok, false);
    await a.ask('room:settings', { perms: { chat: 'everyone' } });
    await a.ask('user:mute', { id: b.socket.id });
    assert.equal((await b.ask('chat:send', { text: 'x' })).final, true);
    assert.equal((await b.ask('user:mute', { id: a.socket.id })).ok, false);
  });
  test('co-hosts can’t promote themselves; hosts can hand over', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('user:role', { id: b.socket.id, role: 'cohost' });
    assert.equal((await b.ask('user:role', { id: b.socket.id, role: 'host' })).ok, false);
    assert.ok((await b.ask('player:pause')).ok === false); // nothing playing, but allowed to ask
    await a.ask('user:role', { id: b.socket.id, role: 'host' });
    await a.sees(r => r.hostName === 'Bilal', 'the new host');
  });
  test('statuses: phone locked, stopped with its position', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    b.socket.emit('presence:status', { status: 'pocket' });
    await a.sees(r => r.users.find(u => u.name === 'Bilal')?.status === 'pocket', 'pocket');
    b.socket.emit('presence:status', { status: 'stopped', position: 42.5 });
    await a.sees(r => r.users.find(u => u.name === 'Bilal')?.stopped === 42.5, 'the stopped position');
    b.socket.emit('presence:status', { status: 'hacking' });
    await wait(80);
    assert.equal(a.room.users.find(u => u.name === 'Bilal').status, 'stopped');
  });
  test('signals and files stay inside a room', async () => {
    const a = who('Asha'), b = who('Bilal'), x = who('Stranger');
    const { state } = await a.create();
    await b.join(state.code);
    await x.create();
    let leaked = 0, got = 0;
    for (const ev of ['rtc:signal', 'file:pull', 'file:chunk']) x.socket.on(ev, () => leaked++);
    b.socket.on('file:chunk', p => { got = p.data.byteLength ?? p.data.length; });
    const id = 'c'.repeat(32);
    for (const to of [x.socket.id, b.socket.id]) {
      a.socket.emit('rtc:signal', { to, data: { kind: 'offer' } });
      a.socket.emit('file:pull', { to, id, seq: 0 });
      a.socket.emit('file:chunk', { to, id, seq: 0, data: Buffer.alloc(1000) });
    }
    await until(() => got === 1000);
    a.socket.emit('file:chunk', { to: b.socket.id, id, seq: 1, data: Buffer.alloc(70000) }); // too big
    a.socket.emit('file:have', { ids: [id] });
    await wait(150);
    assert.equal(got, 1000);
    assert.equal(leaked, 0);
    assert.deepEqual((await b.ask('file:find', { id })).from, [a.socket.id]);
    assert.deepEqual((await x.ask('file:find', { id })).from, []);
  });
});

describe('pins: reactions and remarks stay at their second', () => {
  test('a reaction is pinned where it was sent, counts up, and is there for people who come later', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('song:add', { tracks: [fake(4), fake(9)], mode: 'now' });
    await a.ask('player:seek', { position: 10 });
    await b.sees(r => r.position >= 10 && r.media, 'the song at 0:10');
    await wait(500);
    const heard = [];
    a.socket.on('react', x => heard.push(x));
    b.socket.emit('react', { emoji: '🔥', at: 9.2 });    // what Bilal heard a moment ago
    b.socket.emit('react', { emoji: '🔥', at: 9.3 });
    b.socket.emit('react', { emoji: '❤️', at: 900 });    // nonsense: the server knows where the song is
    b.socket.emit('react', { emoji: '💣', at: 9 });       // not one of ours
    await until(() => heard.length === 3, { what: 'three reactions' });
    assert.equal(heard[0].at, 9.2);
    assert.ok(heard[2].at >= 10 && heard[2].at < 13, `clamped to where the room is (${heard[2].at})`);
    await wait(3300); // counted together every three seconds
    await c.join(state.code);
    assert.equal(c.room.pins.key, 'audius:fake4');
    assert.deepEqual(c.room.pins.list.map(p => [p.e, p.n, p.by]), [['🔥', 2, 'Bilal'], ['❤️', 1, 'Bilal']]);
    // Another song has its own pins, and the first song's come back with it.
    await a.ask('media:next');
    await c.sees(r => r.pins.key === 'audius:fake9' && !r.pins.list.length, 'an empty line');
    await a.ask('media:prev');
    await c.sees(r => r.pins.key === 'audius:fake4' && r.pins.list.length === 2, 'the pins again');
  });
  test('a remark keeps the second it was written for, even after the song changed; deleting takes both away', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('song:add', { tracks: [fake(4), fake(9)], mode: 'now' });
    await b.sees(r => r.media?.ref === 'fake4', 'the song');
    const { id, title } = b.room.media;
    await a.ask('media:next');
    await b.sees(r => r.media?.ref === 'fake9', 'the next song');
    const sent = await b.ask('chat:send', { text: 'this drop!', pin: { id, at: 12.34 } });
    assert.ok(sent.ok);
    await until(() => a.chat.some(m => m.text === 'this drop!'), { what: 'the message' });
    const msg = a.chat.find(m => m.text === 'this drop!');
    assert.deepEqual(msg.pin, { key: 'audius:fake4', title, t: 12.3 });
    await a.ask('media:prev');
    await b.sees(r => r.pins.list.some(p => p.text === 'this drop!' && p.name === 'Bilal'), 'the remark on the line');
    assert.ok(!JSON.stringify(b.room.pins).includes(b.clientId));
    await b.ask('chat:send', { text: 'no such song', pin: { id: 12345, at: 3 } });
    await until(() => a.chat.some(m => m.text === 'no such song' && !m.pin), { what: 'a plain message' });
    await b.ask('chat:delete', { id: msg.id });
    const c = who('Chris');
    await c.join(state.code);
    assert.equal(c.room.pins.list.length, 0);
  });
  test('the recap knows the best moment', async () => {
    const a = who('Asha');
    await a.create();
    await a.ask('song:add', { track: fake(2), mode: 'now' });
    await a.sees(r => r.media, 'the song');
    await wait(1100);
    for (let i = 0; i < 4; i++) a.socket.emit('react', { emoji: '🔥', at: 1 });
    await wait(3300);
    const { recap } = await a.ask('room:recap');
    assert.deepEqual({ ...recap.moment, title: '' }, { title: '', at: 1, count: 4, emoji: '🔥' });
  });
});

describe('group picks', () => {
  const likes = (...n) => n.map(i => ({ src: 'audius', ref: `fake${i}`, title: SONG[i][0], author: SONG[i][1] }));
  const SONG = { 0: ['Slow Rain', 'Mira Vale'], 1: ['Night Bus Home', 'Kavi Rao'], 5: ['Chai at Four', 'Mira Vale'], 6: ['Long Way Down', 'Harbour Lights'], 7: ['Monsoon Math', 'Kavi Rao'], 11: ['Glass Garden', 'Anaya Sen'] };
  test('they come from the people here who added their likes, with the reason', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris');
    const { state } = await a.create();
    await b.join(state.code); await c.join(state.code);
    assert.deepEqual((await a.ask('taste:picks')).picks, [], 'nothing is known until someone adds their likes');
    assert.equal((await a.ask('taste:add', { songs: [] })).ok, false);
    const news = [];
    c.socket.on('taste', x => news.push(x.shared));
    await a.ask('taste:add', { songs: likes(0, 1, 6) });
    await b.ask('taste:add', { songs: likes(0, 7) });
    await until(() => news.length === 2 && news[1].length === 2, { what: 'the news for Chris' });
    const { picks, shared } = await c.ask('taste:picks', { for: 'x' });
    assert.deepEqual(new Set(shared), new Set([a.pid, b.pid]));
    assert.equal(picks[0].ref, 'fake0');
    assert.deepEqual(new Set(picks[0].fans), new Set(['Asha', 'Bilal']));
    assert.ok(picks.find(p => p.ref === 'fake1').near.includes('Bilal'), 'Bilal likes the artist through another song');
    assert.ok(!JSON.stringify(picks).includes(a.clientId));
    // What's playing isn't suggested again, and people who leave take their likes with them.
    await a.ask('song:add', { track: fake(0), mode: 'now' });
    await c.sees(r => r.media?.ref === 'fake0', 'the song');
    assert.ok(!(await c.ask('taste:picks', { for: 'y' })).picks.some(p => p.ref === 'fake0'));
    await b.ask('room:leave');
    await until(async () => { await wait(350); const r = await c.ask('taste:picks', { for: String(Math.random()) }); return r.shared.length === 1 && !r.picks.some(p => p.ref === 'fake7'); }, { what: 'Bilal’s likes to go' });
    await a.ask('taste:remove');
    assert.deepEqual((await c.ask('taste:picks', { for: 'z' })).picks, []);
  });
  test('autoplay prefers what the people here like', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('taste:add', { songs: likes(5, 11) });
    await b.ask('taste:add', { songs: likes(11) });
    await a.ask('song:add', { track: fake(3), mode: 'now' });
    await b.sees(r => r.auto?.length >= 3, 'autoplay picks');
    assert.deepEqual(b.room.auto.slice(0, 2).map(q => [q.ref, !!q.group]), [['fake11', true], ['fake5', false]], 'what both like first, then what one of them likes');
    // Likes that arrive while a song plays make autoplay choose again.
    await b.ask('taste:add', { songs: likes(6, 5) });
    await a.sees(r => r.auto[0]?.ref === 'fake5' && r.auto[0].group, 'the new choice');
  });
});

describe('planned parties', () => {
  const linkOf = p => Object.fromEntries(new URLSearchParams(p.room.plan.link));
  const later = ms => ({ plan: { at: Date.now() + ms, tz: 'Asia/Kolkata' } });
  test('songs wait, and at that second the music starts by itself for everyone', async () => {
    const a = who('Asha'), b = who('Bilal');
    const plan = later(4200), { state } = await a.create({ roomName: 'Terrace party', ...plan });
    await b.join(state.code);
    assert.equal(b.room.plan.at, plan.plan.at);
    assert.deepEqual(b.room.plan.coming.map(c => [c.name, !!c.host]), [['Asha', true]]);
    assert.ok((await a.ask('song:add', { track: fake(2), mode: 'now' })).waiting, 'even “play now” waits');
    assert.ok((await b.ask('song:add', { track: fake(5) })).waiting);
    await a.sees(r => r.queue.length === 2, 'both songs waiting');
    assert.equal(a.room.media, null);
    assert.equal((await b.ask('room:plan', { start: true })).ok, false, 'guests can’t start it');
    await b.sees(r => r.media?.ref === 'fake2', 'the first song', 6000);
    assert.equal(b.room.at, plan.plan.at, 'exactly at the planned time');
    assert.ok(Date.now() < plan.plan.at, 'and phones hear about it a moment before');
    assert.equal(b.room.plan.started, true);
    assert.equal(b.room.queue[0].ref, 'fake5');
  });
  test('“I’m coming” works from the invite, without going in', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris');
    const { state } = await a.create({ roomName: 'Terrace party', ...later(3600 * 1000) });
    const yes = await b.ask('room:rsvp', { code: state.code, name: 'Bilal', face: '🐼', clientId: b.clientId });
    assert.ok(yes.ok && yes.coming);
    await a.sees(r => r.plan.count === 2, 'Bilal on the list');
    assert.equal(a.room.plan.coming[1].face, '🐼');
    assert.ok(a.chat.some(m => m.system && m.text === 'Bilal is coming'));
    const peek = await c.ask('room:peek', { code: state.code });
    assert.equal(peek.plan.count, 2);
    assert.ok(!JSON.stringify(peek).includes(b.clientId));
    await b.ask('room:rsvp', { code: state.code, name: 'Bilal', clientId: b.clientId, coming: false });
    await a.sees(r => r.plan.count === 1, 'Bilal off the list');
    assert.equal((await c.ask('room:rsvp', { code: 'ZZZZZZ', name: 'Chris', clientId: c.clientId })).ok, false);
  });
  test('hosts move it, start it early or call it off', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create(later(3600 * 1000));
    await b.join(state.code);
    assert.equal((await b.ask('room:plan', { at: Date.now() + 9e6 })).ok, false);
    assert.equal((await a.ask('room:plan', { at: Date.now() - 5000 })).ok, false, 'not in the past');
    const at = Date.now() + 2 * 3600 * 1000;
    assert.ok((await a.ask('room:plan', { at, tz: 'Europe/London' })).ok);
    await b.sees(r => r.plan.at === at && r.plan.tz === 'Europe/London', 'the new time');
    assert.ok((await a.ask('room:plan', { start: true })).ok);
    await b.sees(r => r.media && r.plan.started, 'an opening song, although nobody picked one');
    assert.equal((await a.ask('room:create', { name: 'Asha', clientId: a.clientId, ...later(90 * 86400000) })).ok, false, 'not a season ahead');
    const again = await a.create(later(3600 * 1000));
    await a.ask('room:plan', { off: true });
    await a.sees(r => r.code === again.state.code && !r.plan, 'an ordinary room again');
    assert.ok((await a.ask('song:add', { track: fake(1) })).started, 'where songs start right away');
  });
  test('a time that comes while nobody’s there: the first to arrive starts the music', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create(later(2600));
    await a.ask('song:add', { track: fake(6) });
    await a.ask('room:leave');
    await wait(3200);
    await b.join(state.code);
    await b.sees(r => r.media?.ref === 'fake6' && r.playing, 'the music');
    assert.ok(b.room.at > Date.now() - 2000, 'from the beginning');
  });
  test('the link brings a lost party back, to its real host, and can’t be made up', async () => {
    const own = await startServer(4116, { JAM_FAKE_MUSIC: music.url, SESSION_SECRET: 'x'.repeat(40) });
    const a = person(own.base, 'Asha');
    const { state } = await a.create({ roomName: 'Diwali night', ...later(3600 * 1000) });
    const party = linkOf(a), { code } = state;
    a.close();
    await own.stop(); // everything it knew is gone
    const next = await startServer(4116, { JAM_FAKE_MUSIC: music.url, SESSION_SECRET: 'x'.repeat(40) });
    const b = person(next.base, 'Bilal'), a2 = person(next.base, 'Asha', a.clientId);
    assert.equal((await b.ask('room:peek', { code })).exists, false);
    const peek = await b.ask('room:peek', { code, party });
    assert.deepEqual([peek.exists, peek.name, peek.host, peek.plan.at], [true, 'Diwali night', 'Asha', state.slices.meta.plan.at]);
    for (const wrong of [{ ...party, o: b.pid || 'AAAAAAAAAAAA' }, { ...party, n: 'Free phones' }, { ...party, t: (Date.now() + 5e6).toString(36) }, { ...party, s: '' }]) assert.equal((await b.join(code, { party: wrong })).ok, false);
    assert.equal((await b.join('ABCDEF', { party })).ok, false, 'nor used for another code');
    assert.ok((await b.join(code, { party })).ok);
    assert.equal(b.room.users[0].role, 'member', 'the first guest isn’t the host');
    await a2.join(code, { party });
    assert.equal(a2.room.users.find(u => u.pid === a2.pid).role, 'owner');
    await b.sees(r => r.users.length === 2 && r.hostId === a2.socket.id, 'the host');
    // Called off for good: the link doesn't bring it back.
    await a2.ask('room:end');
    assert.equal((await b.ask('room:peek', { code, party })).exists, false);
    a2.close(); b.close();
    await next.stop();
  });
  test('link previews say when, and the calendar file has a reminder', async () => {
    const a = who('Asha');
    const at = Date.UTC(new Date().getUTCFullYear() + (new Date().getUTCMonth() === 11 ? 1 : 0), (new Date().getUTCMonth() + 1) % 12, 3, 14, 30);
    const { state } = await a.create({ roomName: 'Tara, 30; <b>party</b>', plan: { at, tz: 'Asia/Kolkata' } });
    const { link } = a.room.plan, page = await (await fetch(`${base}/r/${state.code}?${link}`)).text();
    assert.match(page, /og:title" content="Tara, 30; &lt;b&gt;party&lt;\/b&gt;: \w+,? 3 \w+[^"]* 8:00 pm IST"/);
    assert.ok(page.includes('id="joinName">Tara, 30; &lt;b&gt;party&lt;/b&gt;<') && page.includes('id="joinGo">I’m coming<'), 'and the page is the invitation');
    const res = await fetch(`${base}/calendar?code=${state.code}&${link}`), ics = await res.text();
    assert.match(res.headers.get('content-type'), /^text\/calendar/);
    assert.ok(ics.includes('SUMMARY:Tara\\, 30\\; <b>party</b>\r\n') && ics.includes('TRIGGER:-PT10M'));
    assert.ok(ics.includes(`DTSTART:${new Date(at).toISOString().replace(/[-:]|\.\d+/g, '')}\r\n`));
    assert.ok(ics.split('\r\n').every(l => Buffer.byteLength(l) <= 75));
    assert.equal((await fetch(`${base}/calendar?code=${state.code}`)).status, 400);
  });
});

describe('loud mode', () => {
  test('phones get their places, hosts pick the effect, and someone who leaves makes room', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris');
    const { state } = await a.create();
    await b.join(state.code); await c.join(state.code);
    assert.equal((await b.ask('loud:join')).ok, false, 'only a host can start it');
    await a.ask('loud:join'); await b.ask('loud:join'); await c.ask('loud:join'); await c.ask('loud:join');
    await b.sees(r => r.loud?.phones.length === 3, 'three phones, nobody twice');
    assert.deepEqual(b.room.loud.phones.map(p => p.name), ['Asha', 'Bilal', 'Chris']);
    assert.equal((await b.ask('loud:set', { effect: 'circle' })).ok, false);
    await a.ask('loud:set', { effect: 'circle' });
    await a.ask('loud:set', { id: c.socket.id, to: 0 });
    await b.sees(r => r.loud.effect === 'circle' && r.loud.phones[0].name === 'Chris', 'the effect and the new order');
    await a.ask('loud:set', { effect: 'explode' });
    assert.equal(b.room.loud.effect, 'circle');
    c.close();
    await b.sees(r => r.loud.phones.length === 2, 'Chris gone');
    await a.ask('loud:leave'); await b.ask('loud:leave');
    await b.sees(r => r.loud === null, 'and the last one switches it off');
  });
  test('lining up: one phone listens, the others hear what to change, and nobody else can say so', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris'), news = [], moves = {};
    const { state } = await a.create();
    await b.join(state.code); await c.join(state.code);
    await a.ask('loud:join');
    assert.equal((await a.ask('loud:tune')).ok, false, 'one phone has nothing to line up with');
    await b.ask('loud:join');
    assert.equal((await c.ask('loud:tune')).ok, false, 'not from outside the group');
    b.socket.on('loud:tune', t => news.push(t));
    for (const p of [a, b, c]) p.socket.on('loud:trim', x => { moves[p.name] = x.ms; });
    const done = new Promise(r => a.socket.on('loud:tuned', r));
    const { tune } = await b.ask('loud:tune');
    await until(() => news.length, { what: 'the plan' });
    assert.deepEqual(news[0].order, [a.socket.id, b.socket.id]);
    assert.ok(news[0].at - Date.now() > 1500 && news[0].listener === b.socket.id);
    assert.equal((await a.ask('loud:tune')).ok, false, 'one at a time');
    assert.equal((await a.ask('loud:trims', { id: tune.id, trims: { [b.socket.id]: 500 } })).ok, false, 'only the listener’s word counts');
    await b.ask('loud:trims', { id: tune.id, trims: { [a.socket.id]: 42.34, [b.socket.id]: 'x', [c.socket.id]: 9 }, apart: 42.3 });
    assert.deepEqual((await done).heard, [a.socket.id]);
    assert.deepEqual(moves, { Asha: 42.3 });
  });
});

describe('friends', () => {
  const KEY = 'a1'.repeat(16), OTHER = 'b2'.repeat(16);
  const news = p => { p.heard = []; for (const e of ['here', 'gone', 'note']) p.socket.on(`friends:${e}`, d => p.heard.push({ e, ...d })); return p; };
  const listening = { room: 'Terrace', people: 2, playing: true, open: 'join', code: 'ABCDEF', song: { title: 'Slow Rain', author: 'Mira Vale', art: 'https://x.example/a.jpg' } };
  test('two people who share a key see each other come, play and go; nobody else does', async () => {
    const a = news(who('Asha')), b = news(who('Bilal')), c = news(who('Chris'));
    await c.ask('friends:hello', { keys: [OTHER], name: 'Chris', state: listening });
    const first = await a.ask('friends:hello', { keys: [KEY], name: 'Asha', face: '🦊', state: { open: 'ask' } });
    assert.ok(first.ok && first.ids.length === 1 && !JSON.stringify(first).includes(KEY));
    await b.ask('friends:hello', { keys: [KEY], name: 'Bilal', state: listening });
    await until(() => a.heard.some(h => h.e === 'here' && h.hello), { what: 'Bilal arriving' });
    const h = a.heard[0];
    assert.deepEqual([h.f, h.name, h.state.song.title, h.state.code, h.state.people], [first.ids[0], 'Bilal', 'Slow Rain', 'ABCDEF', 2]);
    a.socket.emit('friends:say', { f: first.ids[0], name: 'Asha', face: '🦊', state: { open: 'ask' } });
    await until(() => b.heard.some(x => x.name === 'Asha' && x.face === '🦊' && x.state.code === ''), { what: 'Asha answering' });
    // Anything odd is cleaned, a code goes along only with an open door, and hiding sends nothing about you.
    a.heard.length = 0;
    b.socket.emit('friends:say', { state: { ...listening, open: 'ask', song: { title: 'x'.repeat(200), author: 'y'.repeat(200), art: 'javascript:alert(1)' }, evil: true } });
    await until(() => a.heard.length, { what: 'the odd one' });
    assert.deepEqual([a.heard[0].state.code, a.heard[0].state.song.title.length, a.heard[0].state.song.art, a.heard[0].state.evil], ['', 120, '', undefined]);
    b.socket.emit('friends:say', { state: null });
    await until(() => a.heard.at(-1).state === null, { what: 'hiding' });
    b.close();
    await until(() => a.heard.some(x => x.e === 'gone'), { what: 'Bilal leaving' });
    assert.equal(c.heard.length, 0, 'strangers hear nothing');
  });
  test('asking to join goes only to friends, and only a yes carries the room code', async () => {
    const a = news(who('Asha')), b = news(who('Bilal')), c = news(who('Chris'));
    const { ids: [f] } = await a.ask('friends:hello', { keys: [KEY], name: 'Asha', state: null });
    await b.ask('friends:hello', { keys: [KEY], name: 'Bilal', state: listening });
    assert.equal((await c.ask('friends:note', { f, to: b.socket.id, kind: 'ask' })).ok, false, 'knowing the name of a friendship isn’t having its key');
    await a.ask('friends:note', { f, to: b.socket.id, kind: 'ask' });
    await until(() => b.heard.some(x => x.kind === 'ask' && x.from === a.socket.id), { what: 'the question' });
    await b.ask('friends:note', { f, to: a.socket.id, kind: 'yes', code: 'ABCDEF' });
    await until(() => a.heard.some(x => x.kind === 'yes' && x.code === 'ABCDEF'), { what: 'the answer' });
    assert.equal((await a.ask('friends:note', { f, to: b.socket.id, kind: 'dance' })).ok, false);
  });
  test('becoming friends needs both people in one room, and both to agree', async () => {
    const a = who('Asha'), b = who('Bilal'), far = who('Chris'), got = [];
    const { state } = await a.create();
    await b.join(state.code); await far.create();
    b.socket.on('friend:offer', x => got.push(x)); a.socket.on('friend:accepted', x => got.push(x));
    assert.equal((await a.ask('friend:offer', { id: far.socket.id, key: KEY })).ok, false, 'not someone in another room');
    assert.equal((await a.ask('friend:offer', { id: b.socket.id, key: 'short' })).ok, false);
    assert.ok((await a.ask('friend:offer', { id: b.socket.id, key: KEY })).ok);
    await until(() => got.length === 1, { what: 'the offer' });
    assert.deepEqual([got[0].name, got[0].pid, got[0].key], ['Asha', a.pid, KEY]);
    assert.ok(!JSON.stringify(got).includes(a.clientId));
    await b.ask('friend:accept', { id: got[0].from, key: KEY });
    await until(() => got.length === 2, { what: 'the yes' });
    assert.deepEqual([got[1].name, got[1].pid], ['Bilal', b.pid]);
  });
});

describe('calling people back', () => {
  test('a host calls those who were here and want it: encrypted, not too often, and not the others', async () => {
    const got = [], shop = http.createServer((q, r) => { const parts = []; q.on('data', d => parts.push(d)); q.on('end', () => { got.push({ path: q.url, head: q.headers, body: Buffer.concat(parts) }); r.writeHead(q.url === '/gone' ? 410 : 201); r.end(); }); });
    await new Promise(done => shop.listen(4397, done));
    const pair = crypto.createECDH('prime256v1'); pair.generateKeys();
    const site = await startServer(4396, { JAM_FAKE_MUSIC: music.url, JAM_LIMIT_SCALE: '1', JAM_PUSH_TEST: 'http://localhost:4397/', PUSH_PUBLIC_KEY: pair.getPublicKey('base64url'), PUSH_PRIVATE_KEY: pair.getPrivateKey('base64url') });
    try {
      const at = n => person(`http://localhost:4396`, n), browser = () => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { e, auth: crypto.randomBytes(16) }; };
      const a = at('Asha'), b = at('Bilal'), c = at('Chris'), d = at('Dev'), mine = browser(), old = browser();
      const sub = (path, x) => ({ endpoint: `http://localhost:4397${path}`, keys: { p256dh: x.e.getPublicKey('base64url'), auth: x.auth.toString('base64url') } });
      const { state } = await a.create({ roomName: 'Rooftop' });
      for (const p of [b, c, d]) await p.join(state.code);
      assert.equal((await b.ask('call:me', { sub: sub('/bilal', mine) })).ok, true);
      assert.equal((await d.ask('call:me', { sub: sub('/gone', old) })).ok, true);
      assert.equal((await c.ask('call:me', { sub: { endpoint: 'https://evil.example/', keys: sub('/x', old).keys } })).ok, false);
      assert.equal((await a.ask('call:list')).people.length, 0, 'whoever is here needs no call');
      assert.equal((await b.ask('call:ring', {})).ok, false, 'a guest can’t call');
      for (const p of [b, c, d]) { await p.ask('room:leave', {}).catch(() => {}); p.socket.close(); }
      await a.sees(r => r.users.length === 1, 'everyone gone');
      const { people } = await a.ask('call:list');
      assert.deepEqual(people.map(p => [p.name, p.can]).sort(), [['Bilal', true], ['Chris', false], ['Dev', true]]);
      await a.ask('song:add', { tracks: [{ src: 'audius', ref: 'fake2' }], mode: 'now' });
      assert.deepEqual(await a.ask('call:ring', {}), { ok: true, sent: 1, rest: 0 });
      // Bilal's browser opens the letter, the way the standard says.
      const { body, head } = got.find(x => x.path === '/bilal'), salt = body.subarray(0, 16), theirs = body.subarray(21, 86), kdf = (s, k, i, n) => Buffer.from(crypto.hkdfSync('sha256', k, s, i, n));
      const ikm = kdf(mine.auth, mine.e.computeSecret(theirs), Buffer.concat([Buffer.from('WebPush: info\0'), mine.e.getPublicKey(), theirs]), 32);
      const open = crypto.createDecipheriv('aes-128-gcm', kdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), kdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12));
      open.setAuthTag(body.subarray(-16));
      const note = JSON.parse(Buffer.concat([open.update(body.subarray(86, -16)), open.final()]).subarray(0, -1).toString());
      assert.deepEqual([note.title, note.body, note.url], ['Asha is playing', 'Marigold', `/?room=${state.code}`], 'the song is the reason to come');
      const [, jwt] = /^vapid t=([^,]+), k=/.exec(head.authorization), [h, p, sig] = jwt.split('.'), pub = pair.getPublicKey();
      assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } }), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), 'signed by this site');
      assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'http://localhost:4397');
      assert.deepEqual((await a.ask('call:list')).people.map(x => [x.name, x.can]).sort(), [['Bilal', true], ['Chris', false], ['Dev', false]], 'an address that’s gone is forgotten');
      assert.deepEqual(await a.ask('call:ring', {}), { ok: true, sent: 0, rest: 1 }, 'the same person isn’t called twice in a row');
    } finally { await site.stop(); shop.close(); }
  });
});

describe('reels together', () => {
  test('one list for everybody, one step at a time, and the music comes back', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('song:add', { tracks: [{ src: 'audius', ref: 'fake1' }], mode: 'now' });
    assert.equal((await b.ask('reels:start', { topic: 'nothing at all' })).reason, 'none');
    assert.equal((await b.ask('reels:start', { topic: 'cricket' })).ok, true);
    await a.sees(r => r.reels?.topic === 'cricket' && !r.playing, 'the reels, with the music paused');
    const { now } = a.room.reels;
    // Two people swipe at the same moment: that's one reel further, not two.
    await Promise.all([a.ask('reels:go', { from: now.id, step: 1 }), b.ask('reels:go', { from: now.id, step: 1 })]);
    await b.sees(r => r.reels.now.id !== now.id && r.reels.back, 'the next one');
    assert.equal(b.room.reels.left, 10);
    await b.ask('reels:go', { from: b.room.reels.now.id, step: -1 });
    await a.sees(r => r.reels.now.id === now.id && !r.reels.back, 'and back again');
    // Shared ones come next, in the order they came in. Only real links to a reel.
    const add = url => b.ask('reels:add', { url });
    assert.equal((await add('https://www.instagram.com/reel/DAbc_123-x/?igsh=abc')).ahead, 0);
    assert.equal((await add('https://youtube.com/shorts/abcdefghijk')).ahead, 1);
    assert.equal((await add('instagram.com/somebody/reel/DAbc_123-x/')).there, true);
    for (const bad of ['https://www.instagram.com/somebody/', 'https://evil.example/reel/DAbc_123-x/', 'https://www.instagram.com/share/reel/BAxyz12345', 'javascript:alert(1)', null, { a: 1 }]) assert.ok((await add(bad)).error, String(bad));
    await a.sees(r => r.reels.next?.src === 'instagram' && r.reels.next.ref === 'DAbc_123-x' && r.reels.next.by === 'Bilal', 'Bilal’s reel next');
    // Near the end of the list, more of the same follow.
    for (let i = 0; i < 9; i++) { const from = a.room.reels.now.id; await a.ask('reels:go', { from, step: 1 }); await a.sees(r => r.reels.now.id !== from, 'one further'); } // the news comes a moment after the answer
    await a.sees(r => r.reels.left > 8, 'more of them');
    await b.ask('reels:end');
    await a.sees(r => !r.reels && r.playing, 'the music again');
    // Somebody plays a song: the reels are over.
    await a.ask('reels:start', { topic: 'dance' });
    await a.sees(r => r.reels, 'reels');
    await a.ask('player:play');
    await b.sees(r => !r.reels && r.playing, 'music instead of reels');
  });
  test('the host decides who may', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('room:settings', { perms: { skip: 'hosts', add: 'hosts' } });
    for (const [e, p] of [['reels:start', {}], ['reels:add', { url: 'https://www.instagram.com/reel/DAbc_123-x/' }], ['reels:end', {}]]) assert.equal((await b.ask(e, p)).ok, false, e);
    await a.ask('reels:start', {});
    await b.sees(r => r.reels, 'the reels');
    assert.equal((await b.ask('reels:go', { from: b.room.reels.now.id, step: 1 })).ok, false);
  });
});

describe('radio show', () => {
  test('hosts go on air, listeners ask, and nobody speaks without being let in', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris'), told = [];
    const { state } = await a.create();
    await b.join(state.code); await c.join(state.code);
    assert.equal((await b.ask('show:start')).ok, false, 'not a guest');
    assert.equal((await b.ask('show:ask')).ok, false, 'nothing to ask for yet');
    await a.ask('show:start');
    await b.sees(r => r.show?.air.join() === a.socket.id, 'Asha on air');
    b.socket.on('show:invited', x => told.push(['invited', x.by])); b.socket.on('show:off', x => told.push(['off', x.by]));
    await b.ask('show:ask'); await c.ask('show:ask'); await c.ask('show:ask', { on: false });
    await a.sees(r => r.show.asks.join() === b.socket.id, 'one hand up');
    assert.equal((await b.ask('show:join')).ok, false, 'asking isn’t enough');
    assert.equal((await c.ask('show:air', { id: c.socket.id })).ok, false, 'and guests can’t let anyone in');
    await a.ask('show:air', { id: b.socket.id });
    await until(() => told.length === 1, { what: 'the invitation' });
    assert.ok(!a.room.show.air.includes(b.socket.id), 'not on air until their own microphone is on');
    await b.ask('show:join');
    await c.sees(r => r.show.air.length === 2 && !r.show.asks.length, 'both on air');
    await a.ask('user:mute', { id: b.socket.id });
    await c.sees(r => r.show.air.length === 1, 'Bilal off air');
    await until(() => told.length === 2, { what: 'being told' });
    assert.deepEqual(told, [['invited', 'Asha'], ['off', 'Asha']]);
    a.close();
    await c.sees(r => r.show === null, 'an empty studio ends the show');
  });
});

describe('guess the song', () => {
  test('tap mode: one answer, points for the right one, music comes back after', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('song:add', { track: fake(9), mode: 'now' });
    await a.ask('room:settings', { perms: { games: 'hosts' } });
    assert.equal((await b.ask('game:start', { query: 'trending' })).ok, false);
    await a.ask('room:settings', { perms: { games: 'everyone' } });
    assert.ok((await b.ask('game:start', { query: 'trending', rounds: 3, seconds: 10, mode: 'tap' })).ok);
    await b.sees(r => r.game?.status === 'round' && r.media.hidden, 'round 1');
    assert.equal(b.room.game.choices.length, 4);
    assert.equal(b.room.game.correct, null);
    assert.ok(!JSON.stringify(b.room.media).includes('tone-'));
    let right = 0;
    for (let round = 1; round <= 3; round++) {
      await b.sees(r => r.game.status === 'round' && r.game.round === round, `round ${round}`, 9000);
      // Bilal and Asha answer differently until one is right
      const answers = await Promise.all([a.ask('game:answer', { round, choice: 0 }), b.ask('game:answer', { round, choice: 1 })]);
      right += answers.filter(x => x.correct).length;
      assert.equal((await b.ask('game:answer', { round, choice: 2 })).ok, false);
      await b.sees(r => r.game.status === 'reveal' && r.game.round === round, 'the reveal', 3000);
      assert.ok(b.room.game.correct >= 0 && b.room.game.answer.title);
    }
    await b.sees(r => r.game.status === 'over', 'the end', 9000);
    assert.equal(b.room.game.scores.reduce((n, s) => n + s.correct, 0), right);
    await b.sees(r => r.media.ref === 'fake9' && r.playing, 'the music coming back');
  });
  test('type mode: a right answer in chat scores and stays secret', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('song:add', { tracks: [fake(0), fake(1), fake(2)], mode: 'now' });
    assert.ok((await a.ask('game:start', { source: 'room', mode: 'type', rounds: 3, seconds: 30, difficulty: 'hard' })).ok);
    await b.sees(r => r.game?.status === 'round', 'round 1');
    const titles = ['Slow Rain', 'Night Bus Home', 'Marigold'];
    let ok = null;
    for (const t of titles) { const r = await b.ask('chat:send', { text: t.toLowerCase() }); if (r.guessed) { ok = t; break; } }
    assert.ok(ok);
    assert.ok(!a.chat.some(m => !m.system && m.text === ok.toLowerCase()));
    await a.sees(r => r.game.scores.find(s => s.name === 'Bilal').points > 0, 'points');
    await a.ask('game:stop');
    await b.sees(r => r.game.status === 'over', 'game over');
    assert.ok((await a.ask('game:close')).ok);
  });
});

describe('website and live server on different hosts', () => {
  let live, site;
  before(async () => {
    live = await startServer(4114, { JAM_FAKE_MUSIC: music.url, SITE_URL: 'https://jam.example, https://www.jam.example' });
    site = await startServer(4115, { JAM_FAKE_MUSIC: music.url, LIVE_URL: live.base });
  });
  after(async () => { await live.stop(); await site.stop(); });
  const from = (origin, server = live) => person(server.base, 'Asha', undefined, { extraHeaders: origin ? { origin } : {} });

  test('only our own pages can open a live connection', async () => {
    for (const origin of ['https://jam.example', 'https://www.jam.example', 'http://localhost:4114', null]) {
      const p = from(origin);
      assert.ok((await p.create()).ok, `${origin} may`);
      p.close();
    }
    const evil = from('https://evil.example');
    const why = await new Promise(r => { evil.socket.once('connect', () => r('connected')); evil.socket.once('connect_error', () => r('refused')); });
    assert.equal(why, 'refused');
    evil.close();
  });
  test('invite links on the website show the room from the live server, and still work when it sleeps', async () => {
    const p = from('https://jam.example');
    const { state } = await p.create({ roomName: 'Terrace' });
    await p.ask('song:add', { track: fake(4), mode: 'now' });
    const page = await (await fetch(`${site.base}/r/${state.code}`)).text();
    assert.match(page, /Join “Terrace” on OneMeet/);
    assert.match(page, /Playing now: Neon Autorickshaw/);
    const info = await (await fetch(`${live.base}/api/room/${state.code}`)).json();
    assert.deepEqual(Object.keys(info.room).sort(), ['description', 'host', 'name', 'now', 'people', 'play'], 'no more than an invitation says');
    assert.match(page, /id="joinHost">[^<]+ invited you to<[^]*id="joinName">Terrace<[^]*id="joinLine">Playing Neon Autorickshaw/, 'and the invitation is in the page');
    assert.equal((await (await fetch(`${live.base}/api/room/ZZZZZZ`)).json()).room, null);
    assert.equal((await fetch(`${live.base}/api/room/nope`)).status, 400);
    const party = await p.create({ roomName: 'Terrace party', plan: { at: Date.now() + 86400000, tz: 'Asia/Kolkata' } }), invite = `/r/${party.state.code}?${party.state.slices.meta.plan.link}`;
    assert.match(await (await fetch(site.base + invite)).text(), /og:title" content="Terrace party: \w+day/);
    p.close();
    const lonely = await startServer(4116, { LIVE_URL: 'http://localhost:4199' }); // nobody there
    const plain = await (await fetch(`${lonely.base}/r/${state.code}`)).text();
    assert.match(plain, /You’re invited to OneMeet/);
    assert.match(plain, /id="joinName">You’re invited</, 'the rest comes when the live server is awake');
    const asleep = await (await fetch(lonely.base + invite)).text();
    assert.match(asleep, /og:title" content="You’re invited: \w+day/, 'the time is in the link');
    assert.ok(!/content="[^"]*Terrace party[^"]*"><meta property="og:desc/.test(asleep), 'its names could be anyone’s words, so they wait for the live server');
    await lonely.stop();
    // The website can tell whether its visitors get through to the live server.
    const refused = await fetch(`${site.base}/readyz`);
    assert.equal(refused.status, 503, 'this website isn’t on the live server’s list');
    assert.match((await refused.json()).live.why, /SITE_URL/);
    const friend = await startServer(4118, { SITE_URL: 'https://localhost:4119' }), welcome = await startServer(4119, { LIVE_URL: friend.base });
    assert.equal((await (await fetch(`${welcome.base}/readyz`)).json()).live.ok, true);
    await friend.stop(); await welcome.stop();
  });
  test('files passed on through the server stop at the daily limit, and people are told', async () => {
    const small = await startServer(4117, { RELAY_MB_PER_DAY: '0.1' });
    const a = person(small.base, 'Asha'), b = person(small.base, 'Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    const id = 'c'.repeat(32), got = [];
    b.socket.on('file:chunk', c => got.push(c.seq));
    const refused = new Promise(r => b.socket.once('file:refused', r));
    for (const seq of [0, 1, 2]) a.socket.emit('file:chunk', { to: b.socket.id, id, seq, data: Buffer.alloc(48 * 1024) });
    assert.equal((await refused).id, id);
    assert.deepEqual(got, [0, 1]);
    a.close(); b.close();
    await small.stop();
  });
  test('the live server answers the website, and nobody else, across addresses', async () => {
    const ask = origin => fetch(`${live.base}/healthz`, { headers: { origin } });
    assert.equal((await ask('https://jam.example')).headers.get('access-control-allow-origin'), 'https://jam.example');
    assert.equal((await ask('https://evil.example')).headers.get('access-control-allow-origin'), null);
    const pre = await fetch(`${live.base}/api/library`, { method: 'OPTIONS', headers: { origin: 'https://jam.example', 'access-control-request-method': 'PUT' } });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get('access-control-allow-headers'), /authorization/);
  });
});

describe('HTTP', () => {
  const get = async p => { const r = await fetch(base + p); return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) }; };
  test('config, search, shelves, health', async () => {
    assert.ok((await get('/api/config')).body.iceServers.length);
    const s = await get('/api/search?q=mira');
    assert.ok(s.body.ok && s.body.songs.length === 2 && s.body.radio.length);
    assert.equal((await get('/api/search')).status, 400);
    // The app asks for songs first and for YouTube by itself, so nobody waits for it.
    const songsOnly = (await get('/api/search?q=pasoori&videos=0')).body, tube = await get('/api/search?q=pasoori&kind=videos');
    assert.deepEqual([songsOnly.videos.length, tube.body.songs.length, tube.body.videos[0].title.startsWith('Pasoori')], [0, 0, true]);
    // One particular song, for a playlist somebody brought along.
    assert.equal((await get(`/api/match?${new URLSearchParams({ title: 'Marigold', artist: 'The Terrace' })}`)).body.track.ref, 'fake2');
    assert.deepEqual((await get(`/api/match?${new URLSearchParams({ title: 'A Song Nobody Has', artist: 'No One' })}`)).body, { ok: true, track: null, why: 'none' });
    assert.equal((await get('/api/match')).status, 400);
    // YouTube is never a match by itself: that's for people to choose. And there's always something to choose from.
    assert.equal((await get(`/api/match?${new URLSearchParams({ title: 'Pasoori', artist: 'Ali Sethi' })}`)).body.why, 'none');
    const others = (await get(`/api/match?${new URLSearchParams({ title: 'Marigold', artist: 'The Terrace', more: 1 })}`)).body.candidates;
    assert.ok(others.length > 3 && others[0].ref === 'fake2' && others.every(t => t.src === 'audius'), JSON.stringify(others.map(t => t.ref)));
    assert.ok((await get('/api/browse?shelf=trending')).body.items.length >= 10);
    const ready = (await get('/readyz')).body;
    assert.ok(ready.ok && ready.version && ready.up >= 0 && ready.memory > 30, JSON.stringify(ready));
    assert.equal((await get('/api/library')).status, 401);
  });
  test('numbers for whoever watches over the server, and for nobody else', async () => {
    const metrics = token => fetch(`${base}/metrics`, token ? { headers: { authorization: `Bearer ${token}` } } : {});
    assert.equal((await metrics()).status, 404);
    assert.equal((await metrics('only-for-test')).status, 404);
    const a = who('Asha');
    await a.create();
    assert.ok((await a.ask('chat:send', { text: 'count me' })).ok);
    const lines = (await (await metrics('only-for-tests')).text()).trim().split('\n'), value = name => Number(lines.find(l => l.startsWith(`${name} `))?.split(' ').at(-1));
    for (const l of lines) assert.match(l, /^(# TYPE \w+ (counter|gauge|summary)|\w+(\{\w+="[^"\\]*"(,\w+="[^"\\]*")*\})? -?\d+(\.\d+)?)$/, 'what Prometheus can read');
    const names = lines.filter(l => l.startsWith('# TYPE')).map(l => l.split(' ')[2]);
    assert.equal(new Set(names).size, names.length, 'every number is described once');
    for (const [name, least] of [['jam_people', 1], ['jam_rooms', 1], ['jam_connections_open', 1], ['jam_actions_total', 1], ['jam_action_ms_count', 1], ['process_resident_memory_bytes', 3e7], ['nodejs_heap_size_used_bytes', 5e6], ['process_cpu_seconds_total', 0.05], ['process_start_time_seconds', 1.7e9]]) assert.ok(value(name) >= least, `${name}: ${value(name)}`);
    assert.ok(value('nodejs_eventloop_lag_p99_seconds') < 1, 'how late it gets to things: while it does one, everyone else waits');
    assert.ok(lines.includes(`jam_info{version="${JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version}"} 1`));
  });
  test('the host’s proxy may keep its connections and use them again', async () => {
    const { headers } = await fetch(`${base}/healthz`);
    assert.ok(Number(/timeout=(\d+)/.exec(headers.get('keep-alive'))[1]) >= 120, 'Render’s and others stay open for up to two minutes: whoever closes first makes a request fail');
  });
  test('invite pages preview the room and can’t be used for scripts', async () => {
    const a = who('Asha');
    const { state } = await a.create({ roomName: '<script>alert(1)</script>' });
    const plain = await (await fetch(`${base}/jam`)).text(), scripts = page => [...page.matchAll(/<script[^>]*>/g)].map(m => m[0]).join('\n');
    const html = await (await fetch(`${base}/r/${state.code}`)).text();
    assert.ok(html.includes('id="joinName">&lt;script&gt;alert(1)&lt;/script&gt;<') && html.includes('<title>Join “&lt;script&gt;'));
    assert.equal(scripts(html), scripts(plain), 'the same scripts as on every other page, and no more');
    assert.ok(html.includes(`<dialog id="joinDialog" data-room="${state.code}"`));
    // Whatever else is put into the link isn't in the page.
    for (const odd of [`/r/${state.code}?t=%22%3E%3Cimg%20src%3Dx%3E&n=%3Cb%3Eno%3C%2Fb%3E&h=%3Cimg%20src%3Dx%3E`, '/r/%22%3E%3Cimg%20src%3Dx%3E']) {
      const page = await (await fetch(base + odd)).text();
      assert.ok(!/<img src=x|<b>no/.test(page) && scripts(page) === scripts(plain), odd);
    }
  });
  test('odd requests get an answer, and never a look inside', async () => {
    const report = await fetch(`${base}/api/report`, { method: 'POST', body: JSON.stringify({ message: { toString: 1 } }), headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(4000) });
    assert.equal(report.status, 200);
    for (const odd of ['/r/%E0%A4%A', '/api/room/%E0%A4%A']) {
      const r = await fetch(base + odd, { signal: AbortSignal.timeout(4000) });
      assert.equal(r.status, 400);
      assert.doesNotMatch(await r.text(), /node_modules|URIError|file:/);
    }
  });
});

describe('nonsense', () => {
  // The names of all events and fields come from the server's own files, so features added later are covered too.
  const code = readdirSync('server', { recursive: true }).filter(f => f.endsWith('.js')).map(f => readFileSync(`server/${f}`, 'utf8')).join('\n');
  const found = pattern => [...new Set([...code.matchAll(pattern)].map(m => m[1]))];
  const events = found(/\b(?:on|wrap|relay)\('([a-z]+(?::[a-z]+)?)'/g).filter(e => !/^(dis)?connect/.test(e)), fields = found(/\bp\??\.([a-zA-Z]+)/g);
  const all = v => Object.fromEntries(fields.map(f => [f, v])), odd = { toString: 1, valueOf: 1 }; // can't be made into text or a number
  test('whatever a browser sends, the server stays up for everyone else', async () => {
    assert.ok(events.length > 70 && events.includes('friends:hello') && fields.length > 60);
    const good = who('Good');
    const { state } = await good.create();
    await Promise.all([undefined, null, 7, 'x', [], [null], odd, all(odd), all([odd]), all(null), all(-1), all({}), all('__proto__'), all('x'.repeat(5000))].map(async nonsense => {
      const inside = who('Inside'), outside = who('Outside');
      await inside.create();
      await inside.ask('song:add', { track: fake(1), mode: 'now' });
      for (const event of [...events, 'error']) for (const p of [inside, outside]) p.socket.emit(event, nonsense, () => {});
      await wait(300);
      inside.close(); outside.close();
    }));
    assert.equal(server.child.exitCode, null, 'the server stopped');
    assert.ok((await good.ask('chat:send', { text: 'still here?' })).ok);
    assert.ok((await who('Later').join(state.code)).ok);
  });
});

describe('what the live server knows about somebody', () => {
  test('only they can see it, and it can all be deleted', async () => {
    const a = who('Asha'), b = who('Bilal'), c = who('Chris');
    const { state } = await a.create();
    await b.join(state.code); await c.join(state.code);
    await b.ask('chat:send', { text: 'from Bilal' }); await c.ask('chat:send', { text: 'from Chris' });
    await b.ask('song:add', { tracks: [{ src: 'audius', ref: 'fake3' }] });
    const mine = await b.ask('me:data', { rooms: [state.code] });
    assert.equal(mine.ok, true);
    assert.equal(mine.rooms[0].pictured, true, 'the picture at the end would have them on it');
    assert.deepEqual(mine.rooms.map(r => [r.code, r.role, r.messages.map(m => m.text)]), [[state.code, 'member', ['from Bilal']]]);
    assert.ok(!JSON.stringify(mine).includes('from Chris') && !JSON.stringify(mine).includes(c.clientId), 'nothing of anybody else');
    // Somebody who was never there learns nothing, not even that the room exists.
    const d = who('Dev');
    assert.deepEqual((await d.ask('me:data', { clientId: d.clientId, rooms: [state.code] })).rooms, []);
    const told = new Promise(r => a.socket.on('state', x => x.reason === 'forget' && r(true)));
    assert.equal((await b.ask('me:forget', { rooms: [state.code] })).ok, true);
    assert.ok(await Promise.race([told, wait(3000)]), 'the others’ screens hear of it');
    assert.deepEqual((await a.ask('room:recap')).recap.who.map(p => p.name).sort(), ['Asha', 'Chris'], 'and the picture at the end goes without them');
    assert.deepEqual((await b.ask('me:data', { rooms: [state.code] })).rooms.flatMap(r => r.messages), []);
    const again = await a.ask('me:data', { rooms: [state.code] });
    assert.equal(again.rooms[0].role, 'owner', 'the room goes on for the others');
    for (const rooms of ['x', [null, {}, '../..'], 7]) assert.deepEqual((await d.ask('me:data', { clientId: d.clientId, rooms })).rooms || [], []);
    for (const p of [{}, null, 7]) assert.equal((await d.ask('me:data', p)).ok, false, 'nobody in particular');
  });
});

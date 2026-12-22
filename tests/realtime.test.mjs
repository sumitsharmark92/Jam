// The realtime server, tested the way browsers use it: a real server process and real sockets.
//   node --test tests/realtime.test.mjs            (add REDIS_TEST_URL to also test two server copies)
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeMusic, DURATIONS } from './fake-music.mjs';
import { person, startServer, until, wait } from './helpers.mjs';
import { positionAt } from '../shared/timeline.js';

const fake = i => ({ src: 'audius', ref: `fake${i}` });
let music, server, base;
const open = [];
const who = (name, id) => { const p = person(base, name, id); open.push(p); return p; };
before(async () => {
  music = await startFakeMusic(4111);
  server = await startServer(4112, { JAM_FAKE_MUSIC: music.url });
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
    const ended = new Promise(r => b.socket.once('room:ended', r));
    assert.ok((await a.ask('room:end')).ok);
    assert.equal((await ended).by, 'Asha');
    assert.equal((await b.join(state.code)).reason, 'not_found');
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
  test('guests can’t control, hosts can: pause, play, seek', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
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
});

describe('the queue', () => {
  test('duplicates, play next, votes, reorder, remove, clear', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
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
    await a.sees(r => r.users.find(u => u.name === 'Bilal').status === 'pocket', 'pocket');
    b.socket.emit('presence:status', { status: 'stopped', position: 42.5 });
    await a.sees(r => r.users.find(u => u.name === 'Bilal').stopped === 42.5, 'the stopped position');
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

describe('guess the song', () => {
  test('tap mode: one answer, points for the right one, music comes back after', async () => {
    const a = who('Asha'), b = who('Bilal');
    const { state } = await a.create();
    await b.join(state.code);
    await a.ask('song:add', { track: fake(9), mode: 'now' });
    assert.equal((await b.ask('game:start', { query: 'trending' })).ok, false);
    assert.ok((await a.ask('game:start', { query: 'trending', rounds: 3, seconds: 10, mode: 'tap' })).ok);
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
    assert.match(page, /Join “Terrace” on JamRoom/);
    assert.match(page, /Playing now: Neon Autorickshaw/);
    const info = await (await fetch(`${live.base}/api/room/${state.code}`)).json();
    assert.deepEqual(Object.keys(info.room).sort(), ['name', 'now'], 'no more than a preview needs');
    assert.equal((await (await fetch(`${live.base}/api/room/ZZZZZZ`)).json()).room, null);
    assert.equal((await fetch(`${live.base}/api/room/nope`)).status, 400);
    p.close();
    const lonely = await startServer(4116, { LIVE_URL: 'http://localhost:4199' }); // nobody there
    const plain = await (await fetch(`${lonely.base}/r/${state.code}`)).text();
    assert.match(plain, /You’re invited to a JamRoom/);
    assert.ok(plain.includes(`/?room=${state.code}`));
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
    assert.ok((await get('/api/browse?shelf=trending')).body.items.length >= 10);
    assert.ok((await get('/readyz')).body.ok);
    assert.equal((await get('/metrics')).status, 404); // off without a token
    assert.equal((await get('/api/library')).status, 401);
  });
  test('invite pages preview the room and can’t be used for scripts', async () => {
    const a = who('Asha');
    const { state } = await a.create({ roomName: '<script>alert(1)</script>' });
    const html = await (await fetch(`${base}/r/${state.code}`)).text();
    assert.ok(html.includes('&lt;script&gt;') && !html.includes('<script>'));
    assert.ok(html.includes(`/?room=${state.code}`));
  });
});

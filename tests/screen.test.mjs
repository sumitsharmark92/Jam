// A phone's screen, shared by the Android app: the page asks for a ticket, the app comes in with it on a connection of its own.
// It isn't a person in the room, it may do nothing but show this one screen, and it survives a change of network.
//   node --test tests/screen.test.mjs      (the part with two server copies needs redis-server)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';
import { person, startServer, until, wait } from './helpers.mjs';

const DROP = 300; // how long a person keeps their place after losing signal; a phone that shares its screen gets three times as long
let server;
before(async () => { server = await startServer(4120, { JAM_DROP_MS: String(DROP), JAM_BEAT_MS: '300' }); });
after(() => server?.stop());

/** The app's connection: hears what the live server tells it, and keeps its pass like the real one. */
function app(base = server.base) {
  const socket = io(base, { path: '/api/socket-io', addTrailingSlash: false, transports: ['websocket'], reconnection: false, forceNew: true });
  const me = { socket, heard: [], signals: [], left: [], ended: null, id: '', pass: '' };
  socket.onAny(event => me.heard.push(event));
  socket.on('rtc:signal', s => me.signals.push(s));
  socket.on('screen:end', e => { me.ended = e.why; });
  socket.on('user:left', e => me.left.push(e.id));
  me.ask = async (event, payload = {}) => { try { return await socket.timeout(4000).emitWithAck(event, payload); } catch { return { ok: false, error: 'timeout' }; } };
  me.join = async payload => { const r = await me.ask('screen:join', payload); if (r.ok) { me.id = r.id; me.pass = r.pass; } return r; };
  me.close = () => socket.close();
  return me;
}
/** What a page hears about shared screens. */
function watcher(p) {
  const w = { started: [], stopped: [], signals: [] };
  p.socket.on('screen:started', x => w.started.push(x));
  p.socket.on('screen:stopped', x => w.stopped.push(x.sharerId));
  p.socket.on('rtc:signal', x => w.signals.push(x));
  return w;
}
/** Asha's room with Bilal in it, and Asha's phone sharing its screen there. */
async function sharing(base = server.base) {
  const asha = person(base, 'Asha'), bilal = person(base, 'Bilal'), sees = watcher(bilal), own = watcher(asha);
  await asha.create({ roomName: 'Film night' });
  await bilal.join(asha.room.code);
  const t = await asha.ask('screen:ticket'), phone = app(base);
  assert.ok(t.ok, t.error);
  const r = await phone.join({ ticket: t.ticket });
  assert.ok(r.ok, r.error);
  await bilal.sees(room => room.sharerId === t.id, 'the shared screen');
  return { asha, bilal, phone, sees, own, id: t.id, ticket: t.ticket, end: () => { for (const x of [asha, bilal, phone]) x.close(); } };
}

test('the app says which room will see the screen before anything is shown, and then shows it', async () => {
  const asha = person(server.base, 'Asha'), bilal = person(server.base, 'Bilal'), sees = watcher(bilal), phone = app();
  await asha.create({ roomName: 'Film night' });
  await bilal.join(asha.room.code);
  const t = await asha.ask('screen:ticket');
  const look = await phone.ask('screen:look', { ticket: t.ticket });
  assert.deepEqual({ ok: look.ok, room: look.room, name: look.name, others: look.others }, { ok: true, room: 'Film night', name: 'Asha', others: 1 });
  assert.equal(asha.room.sharerId, null, 'looking shares nothing');
  const r = await phone.join({ ticket: t.ticket });
  assert.equal(r.id, t.id);
  await until(() => sees.started.length === 1);
  assert.equal(sees.started[0].sharerId, t.id);
  assert.equal(sees.started[0].name, 'Asha');
  await bilal.sees(room => room.sharerId === t.id && room.sharer?.pid === asha.pid && room.sharer.name === 'Asha', 'whose screen it is');
  assert.ok(bilal.chat.some(m => m.system && /Asha started sharing/.test(m.text)));
  assert.equal(bilal.room.users.length, 2, 'the app isn’t a person in the room');
  asha.close(); bilal.close(); phone.close();
});

test('the app and whoever watches are introduced to each other, under one name that stays', async () => {
  const s = await sharing();
  s.bilal.socket.emit('rtc:signal', { to: s.id, data: { kind: 'request' } });
  await until(() => s.phone.signals.length === 1);
  assert.deepEqual(s.phone.signals[0], { from: s.bilal.socket.id, data: { kind: 'request' } });
  s.phone.socket.emit('rtc:signal', { to: s.bilal.socket.id, data: { kind: 'offer', sdp: { type: 'offer', sdp: 'x' } } });
  await until(() => s.sees.signals.length === 1);
  assert.equal(s.sees.signals[0].from, s.id);
  // Whoever closes the page needn't be sent anything more.
  const kabir = person(server.base, 'Kabir');
  await kabir.join(s.asha.room.code);
  const { id } = kabir.socket;
  await kabir.ask('room:leave');
  await until(() => s.phone.left.includes(id), { what: 'the app hearing that somebody left' });
  // A stranger in another room can't reach it.
  const eve = person(server.base, 'Eve');
  await eve.create();
  eve.socket.emit('rtc:signal', { to: s.id, data: { kind: 'request' } });
  await wait(150);
  assert.equal(s.phone.signals.length, 1);
  eve.close(); kabir.close(); s.end();
});

test('it may do nothing but show the screen: no chat, no buttons, and it isn’t told what the room says', async () => {
  const s = await sharing();
  await s.bilal.ask('chat:send', { text: 'a secret between us' });
  assert.equal((await s.phone.ask('chat:send', { text: 'hello from the app' })).ok, false);
  assert.equal((await s.phone.ask('room:end')).ok, false);
  assert.equal((await s.phone.ask('room:join', { code: s.asha.room.code, name: 'App' })).ok, false);
  assert.equal(s.asha.chat.some(m => m.text === 'hello from the app'), false);
  assert.equal(s.asha.room.users.length, 2);
  assert.deepEqual(s.phone.heard.filter(e => ['chat', 'state', 'room:sync'].includes(e)), []);
  s.end();
});

test('a change of network: the same share goes on, and nobody has to start again', async () => {
  const s = await sharing(), again = app();
  s.phone.close();
  await wait(DROP * 1.5); // longer than a person would keep their place
  const r = await again.join({ pass: s.phone.pass });
  assert.ok(r.ok, r.error);
  assert.equal(r.id, s.id);
  await wait(DROP * 3);
  assert.equal(s.bilal.room.sharerId, s.id);
  assert.deepEqual([s.sees.started.length, s.sees.stopped.length], [1, 0], 'for the others nothing happened');
  s.bilal.socket.emit('rtc:signal', { to: s.id, data: { kind: 'request' } });
  await until(() => again.signals.length === 1, { what: 'the new connection being asked' });
  // On a new network the phone is often back before the old connection is noticed to be dead.
  const third = app();
  assert.ok((await third.join({ pass: again.pass })).ok);
  again.close();
  await wait(DROP * 4);
  assert.equal(s.bilal.room.sharerId, s.id, 'the end of the old connection isn’t the end of the share');
  s.bilal.socket.emit('rtc:signal', { to: s.id, data: { kind: 'request' } });
  await until(() => third.signals.length === 1);
  third.close(); s.end();
});

test('the phone is gone for good: the share ends by itself', async () => {
  const s = await sharing();
  s.phone.close();
  await until(() => s.sees.stopped.includes(s.id), { what: 'the end of the share' });
  await s.bilal.sees(room => room.sharerId === null && !room.sharer, 'nobody sharing');
  s.end();
});

test('it ends from the page, from the app, when the person leaves, and when the room does', async () => {
  const page = await sharing();
  page.bilal.socket.emit('screen:stop'); // not his to stop
  await wait(120);
  assert.equal(page.phone.ended, null);
  page.asha.socket.emit('screen:stop');
  await until(() => page.phone.ended === 'page' && page.sees.stopped.includes(page.id));
  assert.equal((await page.phone.ask('screen:join', { pass: page.phone.pass })).ok, false, 'what the page has ended stays ended');
  page.end();

  const notice = await sharing();
  notice.phone.socket.emit('screen:stop');
  await until(() => notice.sees.stopped.includes(notice.id));
  notice.end();

  const left = await sharing();
  await left.asha.ask('room:leave');
  await until(() => left.phone.ended === 'left');
  left.end();

  const over = await sharing();
  await over.asha.ask('room:end');
  await until(() => over.phone.ended === 'over');
  assert.equal((await app().ask('screen:join', { pass: over.phone.pass })).ok, false);
  over.end();
});

test('Android closed the browser’s page to save memory: the share goes on without it', async () => {
  const s = await sharing();
  s.asha.socket.io.engine.close(); // no goodbye
  await s.bilal.sees(room => room.users.length === 1, 'Asha’s page being gone');
  await wait(DROP * 3);
  assert.equal(s.phone.ended, null);
  assert.equal(s.bilal.room.sharerId, s.id);
  s.end();
});

test('whoever is removed from the room takes their screen with them', async () => {
  const asha = person(server.base, 'Asha'), bilal = person(server.base, 'Bilal'), phone = app();
  await asha.create();
  await bilal.join(asha.room.code);
  const t = await bilal.ask('screen:ticket');
  assert.ok((await phone.join({ ticket: t.ticket })).ok);
  await asha.sees(room => room.sharerId === t.id, 'Bilal’s screen');
  assert.ok((await asha.ask('user:kick', { id: bilal.socket.id })).ok);
  await until(() => phone.ended === 'left');
  assert.equal((await app().ask('screen:join', { pass: phone.pass })).ok, false);
  asha.close(); bilal.close(); phone.close();
});

test('one at a time: a laptop and a phone don’t push each other away', async () => {
  const s = await sharing();
  const r = await s.bilal.ask('screen:start', { mode: 'webrtc' });
  assert.equal(r.ok, false);
  assert.match(r.error, /already sharing/);
  assert.equal((await s.bilal.ask('screen:ticket')).ok, false);
  s.asha.socket.emit('screen:stop');
  await s.bilal.sees(room => !room.sharerId, 'the end');
  assert.ok((await s.bilal.ask('screen:start', { mode: 'webrtc' })).ok);
  const t = await s.asha.ask('screen:ticket');
  assert.equal(t.ok, false, 'and now it’s Bilal’s turn');
  s.end();
});

test('tickets: made up, changed, for somebody who left, or for a room they were never in', async () => {
  const asha = person(server.base, 'Asha');
  await asha.create();
  const t = await asha.ask('screen:ticket'), [body, mark] = t.ticket.split('.');
  const says = JSON.parse(Buffer.from(body, 'base64url').toString());
  const forged = `${Buffer.from(JSON.stringify({ ...says, code: 'AAAAAA' })).toString('base64url')}.${mark}`;
  for (const ticket of ['', 'x', 'x.y', forged, `${body}.`, `${body}.${'é'.repeat(mark.length)}`, undefined, 7, null]) assert.equal((await app().ask('screen:join', { ticket })).ok, false, String(ticket));
  assert.equal((await app().ask('screen:join', { pass: t.ticket })).ok, false, 'a ticket isn’t a pass');
  await asha.ask('room:leave');
  const late = await app().ask('screen:join', { ticket: t.ticket });
  assert.equal(late.ok, false);
  assert.equal((await person(server.base, 'Nobody').ask('screen:ticket')).ok, false, 'no room, no ticket');
  asha.close();
});

test('two server copies: the app on one, the room on the other, and one of them dies', { skip: spawnSync('redis-server', ['--version']).status !== 0 && 'redis-server isn’t installed' }, async () => {
  const redis = spawn('redis-server', ['--port', '6394', '--save', '', '--appendonly', 'no', '--dir', mkdtempSync(path.join(tmpdir(), 'jam-screen-'))], { stdio: 'ignore' });
  process.on('exit', () => redis.kill('SIGKILL'));
  await wait(400);
  const env = { REDIS_URL: 'redis://127.0.0.1:6394', JAM_DROP_MS: String(DROP), JAM_BEAT_MS: '400', SESSION_SECRET: 'the same on every copy of the server' };
  const [one, two, three] = await Promise.all([4121, 4122, 4123].map(p => startServer(p, env)));
  try {
    const asha = person(one.base, 'Asha'), bilal = person(two.base, 'Bilal'), sees = watcher(bilal), phone = app(two.base);
    await asha.create();
    await bilal.join(asha.room.code);
    const t = await asha.ask('screen:ticket');
    assert.ok((await phone.join({ ticket: t.ticket })).ok);
    await bilal.sees(room => room.sharerId === t.id && room.sharer?.name === 'Asha', 'the screen, on his copy');
    await asha.sees(room => room.sharerId === t.id, 'the screen, on hers');
    // Signals cross from copy to copy, both ways.
    asha.socket.emit('rtc:signal', { to: t.id, data: { kind: 'request' } });
    await until(() => phone.signals.length === 1, { what: 'Asha’s message to the app on the other copy' });
    // It comes back on another copy, before the old one knows that the old connection is dead.
    const again = app(three.base);
    assert.ok((await again.join({ pass: phone.pass })).ok);
    phone.close();
    await wait(DROP * 5);
    assert.equal(bilal.room.sharerId, t.id);
    assert.deepEqual([sees.started.length, sees.stopped.length], [1, 0]);
    // That copy dies, and the phone with it: the others notice.
    three.child.kill('SIGKILL');
    await until(() => sees.stopped.includes(t.id), { what: 'the others noticing', timeout: 8000 });
    await asha.sees(room => !room.sharerId, 'nobody sharing');
    asha.close(); bilal.close(); again.close();
  } finally { await Promise.all([one, two].map(s => s.stop())); three.child.kill('SIGKILL'); redis.kill('SIGKILL'); }
});

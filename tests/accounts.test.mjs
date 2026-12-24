// Accounts and saved history, over real connections: the live server, the database's real SQL, and people with tokens.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { OWNER_CODE, startSupabase } from './pretend-supabase.mjs';
import { person, startServer, until, wait } from './helpers.mjs';
import { LIST } from '../shared/words.js';

let s, server;
const PORT = 4271, tokens = {};
const env = () => ({ ...s.env, JAM_SAVE_MS: '150', JAM_FAKE_MUSIC: '' });
const join = (name, options = {}) => person(server.base, name, options.clientId, { auth: options.token === null ? {} : { token: options.token ?? tokens[name].access_token } });
const count = async (sql, ...args) => (await s.db.query(`select count(*)::int as n from ${sql}`, args)).rows[0].n;
const songLink = { src: 'link', url: 'https://cdn.example.com/songs/evening.mp3' };
before(async () => {
  s = await startSupabase(4270);
  for (const n of ['Asha', 'Bilal', 'Chitra', 'Dora']) { assert.ok((await s.signup(n)).ok); tokens[n] = await s.signin(n); }
  await s.signup('Sumit', 'a-good-one-9', { ownerCode: OWNER_CODE });
  tokens.Sumit = await s.signin('sumit', 'a-good-one-9');
  server = await startServer(PORT, env());
});
after(async () => { await server.stop(); await s.stop(); });

test('without an account: look, but no rooms', async () => {
  const guest = join('Guest', { token: null });
  const hello = await new Promise(r => guest.socket.once('hello', r));
  assert.deepEqual([hello.accounts, hello.user], [true, null]);
  assert.equal((await guest.create()).reason, 'sign_in');
  const asha = join('Asha');
  await asha.create();
  assert.equal((await guest.join(asha.room.code)).reason, 'sign_in');
  assert.equal((await guest.ask('room:peek', { code: asha.room.code })).name, 'Asha’s room');
  assert.equal((await guest.ask('rooms:live')).ok, true);
  assert.equal((await guest.ask('account:in', { token: tokens.Bilal.access_token })).user, 'Bilal');
  assert.equal((await guest.join(asha.room.code)).ok, true, 'and in, without connecting again');
  assert.equal((await guest.ask('account:in', { token: tokens.Chitra.access_token })).reason, 'in_room');
  guest.close(); asha.close();
});

test('only genuine tokens count', async () => {
  const [h, p, sig] = tokens.Asha.access_token.split('.');
  const part = o => Buffer.from(JSON.stringify(o)).toString('base64url'), claims = JSON.parse(Buffer.from(p, 'base64url')), head = JSON.parse(Buffer.from(h, 'base64url'));
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const signed = (hd, c, key = privateKey) => { const b = `${part(hd)}.${part(c)}`; return `${b}.${crypto.sign('sha256', Buffer.from(b), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`; };
  const user = (await s.db.query("select * from auth.users where email = 'asha@users.sumit-labs.me'")).rows[0];
  const bad = {
    'someone else’s key': signed(head, claims), 'an unknown key': signed({ ...head, kid: 'other' }, claims), 'no signature': `${part({ ...head, alg: 'none' })}.${p}.`, 'a shared-secret trick': `${part({ ...head, alg: 'HS256' })}.${p}.${sig}`,
    'changed claims': `${h}.${part({ ...claims, sub: crypto.randomUUID() })}.${sig}`, 'made admin': `${h}.${part({ ...claims, app_metadata: { ...claims.app_metadata, admin: true } })}.${sig}`,
    expired: s.token(user, crypto.randomUUID(), new Date(), -10), rubbish: 'a.b.c', empty: '', 'a number': 7,
  };
  for (const [what, token] of Object.entries(bad)) {
    const who = person(server.base, 'x', undefined, { auth: { token } });
    const { user: known } = await new Promise(r => who.socket.once('hello', r));
    assert.equal(known, null, what);
    assert.equal((await who.create()).reason, 'sign_in', what);
    who.close();
  }
});

test('one person on two devices, with the same place and role', async () => {
  const phone = join('Asha'), laptop = join('Asha', { clientId: 'another-browser' }), bilal = join('Bilal');
  await phone.create({ name: 'Asha K' });
  await laptop.join(phone.room.code, { name: 'Asha K' });
  await bilal.join(phone.room.code, { name: 'Asha K' }); // the same name, but not the same user ID
  await bilal.sees(r => r.users.length === 3, 'everyone');
  const [a, b, c] = ['phone', 'laptop', 'bilal'].map((_, i) => bilal.room.users.find(u => u.id === [phone, laptop, bilal][i].socket.id));
  assert.equal(a.pid, b.pid);
  assert.notEqual(a.pid, c.pid);
  assert.deepEqual([a.user, b.user, c.user, a.role, b.role, c.role], ['Asha', 'Asha', 'Bilal', 'owner', 'owner', 'member']);
  assert.ok(!JSON.stringify(bilal.room).includes(tokens.Asha.user.id), 'account ids stay on the server');
  // A guest can't get someone's place by naming their account.
  const id = tokens.Asha.user.id, tricks = [`a:${id}`, `a:a:${id}`, `g:a:${id}`, id];
  for (const clientId of tricks) {
    const trick = join('Chitra', { clientId });
    await trick.join(phone.room.code);
    assert.equal(trick.room.users.find(u => u.id === trick.socket.id).role, 'member', clientId);
    trick.close();
  }
  for (const x of [phone, laptop, bilal]) x.close();
});

test('chats and songs are saved, with who was there', async () => {
  const asha = join('Asha'), bilal = join('Bilal');
  await asha.create({ name: 'Asha', roomName: 'Saved room' });
  await asha.ask('chat:send', { text: 'before Bilal' });
  await bilal.join(asha.room.code, { name: 'Bilal' });
  const { id } = await bilal.ask('chat:send', { text: 'hello everyone' });
  await asha.ask('chat:react', { id, emoji: '❤️' });
  await bilal.ask('chat:react', { id, emoji: '❤️' });
  const { id: gone } = await asha.ask('chat:send', { text: 'said by mistake' });
  await asha.ask('chat:delete', { id: gone });
  assert.equal((await asha.ask('song:add', { track: songLink, mode: 'now' })).ok, true);
  await until(async () => (await s.api(tokens.Asha.access_token, 'history.songs')).songs?.length, { what: 'the song' });
  const room = (await s.api(tokens.Bilal.access_token, 'history.rooms')).rooms.find(r => r.name === 'Saved room');
  const chat = async who => (await s.api(tokens[who].access_token, 'history.chat', { room: room.id })).messages.map(m => [m.user, m.text, m.reactions?.['❤️'] || 0]);
  await until(async () => (await chat('Asha'))[0]?.[2] === 2, { what: 'the reactions' });
  assert.deepEqual(await chat('Asha'), [['Bilal', 'hello everyone', 2], ['Asha', 'before Bilal', 0]]);
  assert.deepEqual(await chat('Bilal'), await chat('Asha'), 'he was shown the messages from before he came');
  assert.deepEqual(await chat('Chitra'), []);
  const { songs: [song] } = await s.api(tokens.Asha.access_token, 'history.songs');
  assert.deepEqual([song.by, song.song.src, song.song.url], ['Asha', 'link', songLink.url]);
  await bilal.ask('room:leave');
  await asha.ask('chat:send', { text: 'after Bilal' });
  await until(async () => (await chat('Asha')).length === 3, { what: 'the last message' });
  assert.equal((await chat('Bilal')).length, 2, 'what’s said after he leaves isn’t his to read');
  await asha.ask('room:end');
  await until(async () => (await s.api(tokens.Asha.access_token, 'history.rooms')).rooms.find(r => r.id === room.id).ended, { what: 'the room’s end' });
  asha.close(); bilal.close();
});

test('what’s said in the very moment someone leaves isn’t theirs to read', async t => {
  // On this server's clock, leaving and the next message nearly always share a tick.
  const coarse = await startServer(4275, { ...env(), NODE_OPTIONS: '--import=./tests/coarse-clock.mjs' });
  const [asha, bilal] = ['Asha', 'Bilal'].map(n => person(coarse.base, n, undefined, { auth: { token: tokens[n].access_token } }));
  t.after(() => { asha.close(); bilal.close(); return coarse.stop(); });
  for (let i = 0; i < 6; i++) {
    await asha.create({ roomName: `Moment ${i}` });
    await bilal.join(asha.room.code);
    await bilal.ask('chat:send', { text: `bye ${i}` });
    await bilal.ask('room:leave');
    await asha.ask('chat:send', { text: `private ${i}` });
  }
  await until(async () => await count("app.messages where text like 'private %'") === 6, { what: 'the messages' });
  const read = async (who, q) => (await s.api(tokens[who].access_token, 'history.chat', { q })).messages.map(m => m.text).sort();
  assert.deepEqual(await read('Bilal', 'private'), []);
  assert.equal((await read('Bilal', 'bye')).length, 6, 'his own last words are his to read');
  assert.equal((await read('Asha', 'private')).length, 6);
});

test('while the database is away, rooms work and nothing is lost', async () => {
  const asha = join('Asha');
  await asha.create({ roomName: 'Offline database' });
  const before = await count("app.messages where text like 'kept %'");
  s.state.down = true;
  for (let i = 0; i < 5; i++) { assert.equal((await asha.ask('chat:send', { text: `kept ${i}` })).ok, true); await wait(120); }
  const { saving, ok } = await (await fetch(`${server.base}/readyz`)).json();
  assert.equal(ok, true, 'the live server is still ready for people');
  assert.equal(saving.ok, false);
  s.state.down = false;
  await until(async () => await count("app.messages where text like 'kept %'") === before + 5, { what: 'the messages', timeout: 15000 });
  await until(async () => (await (await fetch(`${server.base}/readyz`)).json()).saving.ok, { what: 'saving to be fine again' });
  asha.close();
});

test('reports carry the message as the server knows it', async () => {
  const asha = join('Asha'), bilal = join('Bilal');
  await asha.create({ name: 'Asha' });
  await bilal.join(asha.room.code, { name: 'Bilal' });
  await asha.ask('chat:send', { text: 'just before' });
  const { id } = await bilal.ask('chat:send', { text: 'something awful' });
  assert.equal((await asha.ask('report', { kind: 'message', id, reason: 'rude', note: 'please look', message: 'made up by me' })).ok, true);
  assert.equal((await asha.ask('report', { kind: 'person', id: bilal.socket.id, reason: 'spam' })).ok, true);
  assert.equal((await asha.ask('report', { kind: 'message', id: 'nothing' })).ok, false);
  const reports = await until(async () => { const r = (await s.api(tokens.Sumit.access_token, 'admin.reports')).reports; return r.length === 2 && r; }, { what: 'the reports' });
  const about = reports.find(r => r.kind === 'message');
  assert.deepEqual([about.by, about.about, about.message, about.note, about.code, about.context.map(c => c.text)], ['Asha', 'Bilal', 'something awful', 'please look', asha.room.code, ['just before']]);
  // The admin deletes it: gone from the history and from the room that's still open.
  const taken = new Promise(r => asha.socket.once('chat:removed', r));
  assert.equal((await s.api(tokens.Sumit.access_token, 'admin.message.delete', { id })).ok, true);
  await asha.ask('chat:send', { text: 'carry on' });
  assert.equal((await taken).id, id);
  asha.close(); bilal.close();
});

test('one odd text can’t stop saving for everyone else', async () => {
  const [asha, bilal] = [join('Asha'), join('Bilal')];
  await asha.create({ roomName: `${'x'.repeat(39)}🎉` });
  await bilal.create();
  const ids = [];
  for (const text of ['with a \u0000 in it', 'half an emoji: \ud83d', `${'x'.repeat(499)}🎉`]) ids.push((await asha.ask('chat:send', { text })).id);
  assert.ok((await asha.ask('report', { kind: 'room', reason: 'other', note: `${'x'.repeat(499)}🎉 \u0000` })).ok);
  ids.push((await bilal.ask('chat:send', { text: 'and mine?' })).id);
  await until(async () => await count('app.messages where id = any($1)', ids) === 4, { what: 'all four messages' });
  const { rows } = await s.db.query('select text from app.messages where id = any($1::text[]) order by array_position($1::text[], id)', [ids]); // two of them can be said in the same millisecond
  assert.deepEqual(rows.map(r => r.text), ['with a in it', 'half an emoji:', 'x'.repeat(499), 'and mine?']);
  asha.close(); bilal.close();
});

test('abusive words are dotted out before anyone sees them, and before they’re saved', async () => {
  const w = Buffer.from(LIST.replace(/\s/g, ''), 'base64').toString('utf8').split(' ').find(x => /^[a-z]{6,9}$/.test(x)), dotted = w[0] + '•'.repeat(w.length - 1);
  const asha = join('Asha'), bilal = join('Bilal');
  await asha.create({ name: `Asha ${w}`, roomName: `${w} room` });
  await bilal.join(asha.room.code);
  assert.equal(bilal.room.name, `${dotted} room`);
  assert.equal(bilal.room.users.find(u => u.user === 'Asha').name, `Asha ${dotted}`);
  await asha.ask('chat:send', { text: `you ${w}, play my song`, cid: 'w1' });
  assert.equal((await until(() => bilal.chat.find(m => m.cid === 'w1'))).text, `you ${dotted}, play my song`);
  await until(async () => await count('app.messages where text = $1', `you ${dotted}, play my song`) === 1);
  assert.equal(await count('app.messages where text like $1', `%${w}%`), 0);
  await asha.ask('room:settings', { name: 'Evening', description: `for ${w}s` });
  await bilal.sees(r => r.name === 'Evening', 'the new name');
  assert.ok(!JSON.stringify(bilal.room).includes(w));
  asha.close(); bilal.close();
});

test('the admin can close any room, and nobody else can', async () => {
  const asha = join('Asha'), bilal = join('Bilal'), sumit = join('Sumit');
  await asha.create({ privacy: 'public' });
  await bilal.join(asha.room.code);
  const { code } = asha.room, out = new Promise(r => bilal.socket.once('room:ended', r));
  assert.equal((await bilal.ask('admin:close', { code })).ok, false);
  assert.equal((await sumit.ask('admin:close', { code: 'ZZZZZZ' })).reason, 'gone');
  assert.equal((await sumit.ask('admin:close', { code })).ok, true);
  assert.equal((await out).by, 'Humtaal’s admin');
  assert.equal((await bilal.join(code)).reason, 'not_found');
  await until(async () => await count('app.rooms where code = $1 and ended_at is not null', code) === 1);
  const note = await s.api(tokens.Sumit.access_token, 'admin.room.closed', { code, why: 'Spam' });
  assert.equal(note.ok, true);
  assert.equal((await s.api(tokens.Bilal.access_token, 'admin.room.closed', { code })).reason, 'not_admin');
  assert.equal(await count("app.decisions where what = 'closed a room' and about = $1", code), 1);
  asha.close(); bilal.close(); sumit.close();
});

test('people the owner has blocked can’t come in', async () => {
  const asha = join('Asha'), bilal = join('Bilal');
  asha.socket.emit('me:blocks', ['bilal']);
  await asha.create();
  const r = await bilal.join(asha.room.code);
  assert.deepEqual([r.ok, r.reason, r.error], [false, 'banned', 'You can’t join this room.']);
  asha.socket.emit('me:blocks', []);
  await until(async () => (await bilal.join(asha.room.code)).ok, { what: 'being let in again' });
  asha.close(); bilal.close();
});

test('a suspended or deleted account is out of its room within a save', async () => {
  const asha = join('Asha'), bilal = join('Bilal'), chitra = join('Chitra');
  await asha.create();
  await bilal.join(asha.room.code);
  await chitra.join(asha.room.code);
  await asha.sees(r => r.users.length === 3, 'everyone');
  const closed = new Promise(r => bilal.socket.once('account:closed', r)), closedToo = new Promise(r => chitra.socket.once('account:closed', r));
  const { access_token } = await s.signin('sumit', 'a-good-one-9');
  assert.equal((await s.api(access_token, 'admin.suspend', { user: 'Bilal', why: 'test' })).ok, true);
  assert.equal((await s.api((await s.signin('chitra')).access_token, 'delete')).ok, true);
  await asha.ask('chat:send', { text: 'anything' }); // something to save
  await closed; await closedToo;
  await asha.sees(r => r.users.length === 1, 'only Asha left');
  assert.equal((await bilal.join(asha.room.code)).reason, 'sign_in');
  await s.api(access_token, 'admin.unsuspend', { user: 'Bilal' });
  asha.close(); bilal.close(); chitra.close();
});

test('what a deleted account wrote leaves rooms that are still open', async () => {
  await s.signup('Eshan');
  const t = await s.signin('eshan'), asha = join('Asha'), eshan = person(server.base, 'Eshan', undefined, { auth: { token: t.access_token } });
  await asha.create();
  await eshan.join(asha.room.code);
  const { id } = await eshan.ask('chat:send', { text: 'I was never here' });
  await asha.ask('chat:send', { text: 'who said that' });
  await eshan.ask('room:leave');
  const taken = new Promise(r => asha.socket.once('chat:removed', r));
  assert.equal((await s.api(t.access_token, 'delete')).ok, true);
  await asha.ask('chat:send', { text: 'hm' });
  assert.equal((await taken).id, id);
  const late = join('Bilal');
  await late.join(asha.room.code);
  assert.deepEqual(late.chat.filter(m => !m.system).map(m => m.text), ['who said that', 'hm']);
  for (const x of [asha, eshan, late]) x.close();
});

test('a room made as a guest stays yours once you have an account', async () => {
  if (spawnSync('redis-server', ['--version']).status !== 0) return; // rooms have to outlive the server for this
  const redis = spawn('redis-server', ['--port', '6398', '--save', '', '--appendonly', 'no', '--loglevel', 'warning'], { stdio: 'ignore' });
  const shared = { REDIS_URL: 'redis://127.0.0.1:6398', SESSION_SECRET: 'the-same-secret-before-and-after' };
  try {
    await wait(300);
    const old = await startServer(4273, shared);
    const [guest, friend, banned] = ['Asha', 'Bilal', 'Mallory'].map(n => person(old.base, n, `browser-of-${n}`));
    await guest.create({ roomName: 'From before' });
    const { code } = guest.room;
    await friend.join(code); await banned.join(code);
    await guest.sees(r => r.users.length === 3, 'everyone');
    await guest.ask('user:kick', { id: banned.socket.id });
    for (const x of [guest, friend, banned]) x.close();
    await wait(600);
    await old.stop();
    const now = await startServer(4274, { ...env(), ...shared });
    const back = person(now.base, 'Asha', 'browser-of-Asha', { auth: { token: tokens.Asha.access_token } });
    assert.equal((await back.join(code)).ok, true);
    assert.deepEqual([back.room.name, back.room.users[0].role, back.room.users[0].user], ['From before', 'owner', 'Asha']);
    const other = person(now.base, 'Bilal', 'browser-of-Bilal', { auth: { token: tokens.Bilal.access_token } });
    assert.equal((await other.join(code)).ok, true);
    assert.equal(other.room.users.find(u => u.user === 'Bilal').role, 'member');
    const again = person(now.base, 'x', 'browser-of-Mallory', { auth: { token: (await s.signin('dora')).access_token } });
    assert.equal((await again.join(code)).reason, 'banned', 'a new account doesn’t undo being removed');
    for (const x of [back, other, again]) x.close();
    await now.stop();
  } finally { redis.kill(); }
});

test('a deleted message doesn’t come back when its room is opened again', async t => {
  if (spawnSync('redis-server', ['--version']).status !== 0) return;
  const redis = spawn('redis-server', ['--port', '6399', '--save', '', '--appendonly', 'no', '--loglevel', 'warning'], { stdio: 'ignore' });
  t.after(() => redis.kill());
  await wait(300);
  const shared = { ...env(), REDIS_URL: 'redis://127.0.0.1:6399' }, signedIn = { auth: { token: tokens.Asha.access_token } };
  const first = await startServer(4276, shared);
  const asha = person(first.base, 'Asha', undefined, signedIn);
  await asha.create({ roomName: 'Asleep' });
  const { id } = await asha.ask('chat:send', { text: 'I wish I hadn’t said this' });
  await asha.ask('chat:send', { text: 'good night' });
  await until(async () => await count('app.messages where id = $1', id) === 1, { what: 'the message to be saved' });
  asha.close();
  await first.stop();
  // Nobody is there, the server is off, and she deletes it on the history page.
  assert.equal((await s.api(tokens.Asha.access_token, 'message.delete', { id })).ok, true);
  const second = await startServer(4277, shared);
  t.after(() => second.stop());
  await until(async () => (await (await fetch(`${second.base}/readyz`)).json()).saving.last !== null, { what: 'the server to have asked what was deleted' });
  const back = person(second.base, 'Asha', undefined, signedIn);
  t.after(() => back.close());
  assert.equal((await back.join(asha.room.code)).ok, true);
  assert.deepEqual(back.chat.filter(m => !m.system).map(m => m.text), ['good night']);
});

test('stopping the server saves the last seconds first', async () => {
  const slow = await startServer(4272, { ...env(), JAM_SAVE_MS: '60000' });
  const asha = person(slow.base, 'Asha', undefined, { auth: { token: tokens.Asha.access_token } });
  await asha.create();
  await asha.ask('chat:send', { text: 'the last words' });
  assert.equal(await count("app.messages where text = 'the last words'"), 0);
  await slow.stop();
  assert.equal(await count("app.messages where text = 'the last words'"), 1);
  asha.close();
});

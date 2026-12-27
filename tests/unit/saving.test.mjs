// The list of what the database doesn't have yet: it goes in pieces, and one entry that can't be saved never holds up the rest.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { until } from '../helpers.mjs';

// A database that answers what the test wants: nothing special, or an error as [status, Postgres's code].
let says = () => null, calls = [];
const things = b => b.rooms.flatMap(r => ['entered', 'left', 'messages', 'plays', 'removed'].flatMap(k => r[k] || [])).concat(b.reports);
const db = http.createServer(async (req, res) => {
  let body = '';
  for await (const part of req.setEncoding('utf8')) body += part;
  const { batch } = JSON.parse(body), no = says(batch, body);
  if (!no) calls.push(batch);
  res.writeHead(no?.[0] || 200, { 'content-type': 'application/json' }).end(JSON.stringify(no ? { code: no[1], message: 'no' } : { ok: true, out: [], heard: 1, removed: [], gone: [] }));
});
await new Promise(r => db.listen(0, r));
Object.assign(process.env, { SIGN_IN: 'on', SUPABASE_URL: `http://localhost:${db.address().port}`, SUPABASE_PUBLISHABLE_KEY: 'k', SUPABASE_RECORD_KEY: 'k', JAM_SAVE_MS: '15', LOG_LEVEL: 'silent', REDIS_URL: '', KV_URL: '' });
const saving = await import('../../server/saving.js');
after(() => db.close());

const asha = { account: crypto.randomUUID(), pid: 'asha', came: Date.now() };
const newRoom = name => ({ uid: crypto.randomUUID(), code: 'ABC234', name, ownerClientId: `a:${asha.account}`, settings: {}, createdAt: Date.now(), clock: 0, users: new Map([['s1', asha]]), messages: [] });
const say = (room, text, id = `m${crypto.randomUUID()}`) => { saving.said(room, { id, ts: Date.now(), text, reactions: {} }, asha); return id; };
const saved = () => calls.flatMap(b => b.rooms.flatMap(r => r.messages || [])).map(m => m.text);
const allSaved = () => until(() => saving.savingState().ok && !saving.savingState().waiting, { what: 'everything to be saved' });
beforeEach(() => { says = () => null; calls = []; });

test('a long list goes in pieces, oldest first, each thing once', async () => {
  const room = newRoom('Busy'), texts = Array.from({ length: 1300 }, (_, i) => `message ${i}`);
  says = () => [503, ''];
  for (const t of texts) say(room, t);
  await until(() => !saving.savingState().ok, { what: 'a try that fails' });
  assert.equal(saving.savingState().waiting, 1300);
  says = () => null;
  await allSaved();
  assert.deepEqual(saved(), texts);
  assert.ok(Math.max(...calls.map(b => things(b).length)) <= 500, 'Supabase stops calls that take long');
  const [r] = calls[0].rooms;
  assert.deepEqual([r.id, r.name, r.owner, r.here], [room.uid, 'Busy', asha.account, [{ u: asha.account, came: asha.came }]]);
});

test('one entry the database refuses is left out, and nobody else notices', async () => {
  const [mine, other] = [newRoom('One'), newRoom('Two')];
  let tries = 0;
  says = b => { tries++; return things(b).some(x => x.text === 'bad') ? [400, '22P02'] : null; };
  for (let i = 0; i < 300; i++) say(i % 2 ? mine : other, i === 123 ? 'bad' : `good ${i}`);
  await allSaved();
  assert.equal(new Set(saved()).size, 299);
  assert.ok(tries < 25, `${tries} calls to find it`);
  say(mine, 'and on it goes');
  await allSaved();
  assert.ok(saved().includes('and on it goes'));
});

test('when the database refuses everything, nothing is thrown away', async () => {
  const room = newRoom('Broken');
  says = () => [400, '22P02'];
  for (let i = 0; i < 20; i++) say(room, `kept ${i}`);
  await until(() => !saving.savingState().ok, { what: 'a try that fails' });
  assert.equal(saving.savingState().waiting, 20);
  says = () => null;
  await allSaved();
  assert.equal(saved().length, 20);
});

test('a slow database gets smaller pieces', async () => {
  const room = newRoom('Slow');
  says = b => (things(b).length > 60 ? [500, '57014'] : null); // “canceling statement due to statement timeout”
  for (let i = 0; i < 500; i++) say(room, `slow ${i}`);
  await allSaved();
  assert.equal(new Set(saved()).size, 500);
});

test('when far too much is waiting the oldest goes, but never what was deleted or reported', async () => {
  const room = newRoom('Long outage');
  says = () => [503, ''];
  const id = say(room, 'deleted later');
  saving.unsaid(room, id);
  saving.report(room, { kind: 'room', reason: 'rude' });
  for (let i = 0; i < 5100; i++) say(room, `long ${i}`);
  assert.equal(saving.savingState().waiting, 5000);
  says = () => null;
  await allSaved();
  assert.deepEqual([saved().length, saved()[0], saved().at(-1)], [4998, 'long 102', 'long 5099']);
  assert.deepEqual(calls.flatMap(b => b.rooms.flatMap(r => r.removed || [])), [id]);
  assert.equal(calls.flatMap(b => b.reports).length, 1);
});

test('what’s deleted before it was saved never leaves the server, and ten hearts are one line', async () => {
  const room = newRoom('Second thoughts');
  let seen = '';
  says = (b, body) => { seen += body; return null; };
  saving.unsaid(room, say(room, 'I wish I hadn’t said this'));
  const id = say(room, 'nice');
  for (let i = 1; i <= 10; i++) saving.reacted(room, { id, user: 'Asha', reactions: { '❤️': Array(i).fill('x') } });
  await allSaved();
  assert.ok(!seen.includes('I wish'));
  assert.deepEqual(calls.flatMap(b => b.rooms.map(r => r.reactions).filter(Boolean)), [{ [id]: { '❤️': 10 } }]);
});

test('text that Postgres can’t keep is mended on the way', async () => {
  const room = newRoom(`${'x'.repeat(10)}😀`.slice(0, 11));
  let sent = '';
  says = (b, body) => { sent += body; return null; };
  say(room, 'hi\u0000there');
  say(room, `${'a'.repeat(499)}😀`.slice(0, 500));
  await allSaved();
  assert.ok(!/\\u0000|\\ud[89a-f]/i.test(sent), 'no half emoji, no NUL');
  assert.deepEqual(saved(), ['hithere', `${'a'.repeat(499)}\ufffd`]);
});

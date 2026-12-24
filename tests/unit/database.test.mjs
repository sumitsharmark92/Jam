// The database's own rules, on a real Postgres: who may make an account, who can read what, and what happens to it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { OWNER_CODE, startSupabase } from '../pretend-supabase.mjs';
import { LIST, rude, rudeId } from '../../shared/words.js';

let s;
const people = {};
const T0 = Date.now() - 3600_000, min = n => T0 + n * 60_000;
before(async () => {
  s = await startSupabase(4261);
  for (const n of ['Asha', 'Bilal', 'Chitra', 'Dev']) {
    const made = await s.signup(n, undefined, { name: `${n} K` });
    assert.ok(made.ok, made.error);
    const t = await s.signin(n);
    people[n] = { recovery: made.recovery, token: t.access_token, refresh: t.refresh_token, id: t.user.id, api: (a, p) => s.api(people[n].token, a, p) };
  }
});
after(() => s.stop());

test('making an account', async () => {
  const say = async (id, pw, more) => (await s.signup(id, pw, more)).reason;
  assert.equal(await say('asha'), 'taken', 'upper and lower case are the same ID');
  for (const bad of ['ab', 'a'.repeat(21), 'has space', 'naïve', '.dot', 'dot.', 'a..b', 'semi;colon', '']) assert.equal(await say(bad, 'long-enough-1'), 'bad_id', bad);
  for (const kept of ['admin', 'Ad.min', 'humtaal', 'HumtaalHelp', 'support1', 'google']) assert.equal(await say(kept, 'long-enough-1'), 'taken', kept);
  assert.equal(await say('esha', 'short'), 'password');
  assert.equal(await say('esha', 'password123'), 'password');
  assert.equal(await say('esha', 'esha123456'), 'password', 'the user ID with numbers after it');
  assert.equal(await say('esha', 'x'.repeat(73)), 'password');
  assert.equal(await say('esha', 'long-enough-1', { agree: false }), 'agree');
  const { me } = await people.Asha.api('me');
  assert.deepEqual([me.user, me.name, me.admin, me.blocked], ['Asha', 'Asha K', false, []]);
});

test('abusive words in names and user IDs: the database agrees with the filter the live server uses', async () => {
  const [any, whole] = Buffer.from(LIST.replace(/\s/g, ''), 'base64').toString('utf8').split('\n').map(l => l.split(' '));
  const tricks = any.filter(w => /^[a-z]+$/.test(w)).slice(0, 25).flatMap(w => [w.toUpperCase(), `${w}99`, `Mr ${w}`, w.replace(/[aeiou]/, v => v.repeat(5)), w.replace('a', '@').replace('i', '1').replace('o', '0'), `${w.slice(0, 2)}\u200b${w.slice(2)}`]);
  const fine = ['chutney', 'Gandhi ji', 'chudail', 'Niger', 'Nigeria', 'Scunthorpe', 'Randeep', 'London', 'MC Stan', 'Chutia', 'Kathua', 'grand', 'ganda', 'Pakistan', 'छोड़', 'लंदन', 'गांधी', 'Asha K', 'Zoë', '🦊', '', 'dj_karan', '455'];
  const names = [...any, ...whole, ...tricks, ...fine];
  const { rows } = await s.db.query('select n, app.rude(x) as rude, app.rude_id(x) as id from unnest($1::text[]) with ordinality t (x, n) order by n', [names]);
  names.forEach((x, i) => { assert.equal(rows[i].rude, rude(x), `name ${i}`); if (/^[\w.]*$/.test(x)) assert.equal(rows[i].id, rudeId(x), `user ID ${i}`); });
  assert.equal(rows.filter(r => r.rude).length, names.length - fine.length);
  // Turned away as a user ID, as a new name, and quietly left out of a new account.
  const w = any.find(x => /^[a-z]{6,9}$/.test(x));
  assert.equal((await s.signup(`${w}_1`)).reason, 'taken');
  assert.equal((await s.api(null, 'id.free', { username: `${w}_1` })).free, false);
  assert.equal((await people.Asha.api('me.save', { name: `I am ${w}` })).reason, 'name');
  assert.equal((await people.Asha.api('me')).me.name, 'Asha K');
  assert.ok((await s.signup('gita', undefined, { name: w })).ok);
  assert.equal((await s.db.query("select name from app.profiles where username = 'gita'")).rows[0].name, 'gita');
  await s.db.query("delete from auth.users where email = 'gita@users.sumit-labs.me'");
});

test('thousands of tries from made-up addresses don’t keep anyone from signing up', async () => {
  const tried = await s.db.query("select count(*)::int as n from generate_series(1, 3200) i, lateral public.account('signup.check', jsonb_build_object('username', 'bot' || i, 'ip', '10.' || i / 65536 || '.' || i / 256 % 256 || '.' || i % 256)) a where a ->> 'ok' = 'true'");
  assert.equal(tried.rows[0].n, 3200, 'nobody was made, so nothing is used up');
  assert.equal((await s.signup('Real.Person')).ok, true);
  const more = async ip => (await s.db.query("select count(*)::int as n from generate_series(1, 90) i, lateral public.account('signup.check', jsonb_build_object('username', 'cat' || i, 'ip', $1::text || i)) a where a ->> 'ok' = 'true'", [ip])).rows[0].n;
  assert.equal(await more('2409:4072:6e8a:1f::'), 80, 'one block of IPv6 addresses is one visitor');
  // The same through the front door: a claim in the header changes nothing.
  const knock = (i, address) => s.post('/functions/v1/account', { action: 'signup', username: `dog${i}`, password: 'short' }, { 'x-forwarded-for': `203.0.113.${i}`, 'x-test-address': address });
  const reasons = [];
  for (let i = 0; i < 85; i++) reasons.push((await knock(i, '198.51.100.7')).reason);
  assert.deepEqual([reasons.filter(r => r === 'password').length, reasons.at(-1)], [80, 'slow_down']);
  assert.equal((await knock(1, '198.51.100.8')).reason, 'password');
  assert.deepEqual(await s.post('/functions/v1/account', { action: 'address' }, { 'x-forwarded-for': '192.0.2.1' }), { ok: true, from: 'cf-connecting-ip', fooled: false });
  await s.db.query("delete from app.tries where kind like 'sign%'");
  await s.db.query("delete from auth.users where email like 'real.person@%'");
  const place = async ip => (await s.db.query('select app.place($1) as p', [ip])).rows[0].p;
  assert.deepEqual([await place('198.51.100.7'), await place(' 2409:4072:6E8A:1f:ffff::1'), await place('::ffff:198.51.100.7')], ['198.51.100.7', '2409:4072:6e8a:1f::', '198.51.100.7']);
  for (const odd of ['', null, 'nonsense', '1.2.3', '1.2.3.4; drop table']) assert.equal(await place(odd), 'unknown', `${odd}`);
});
test('two people asking for one ID at the same moment: one gets it', async () => {
  const both = await Promise.all([s.signup('farah'), s.signup('Farah')]);
  assert.deepEqual(both.map(r => r.ok).sort(), [false, true]);
  assert.equal(both.find(r => !r.ok).reason, 'taken');
});

test('Supabase’s own public sign-up can’t be used to get around ours', async () => {
  const post = body => fetch(`${s.url}/auth/v1/signup`, { method: 'POST', headers: { apikey: s.key, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.status);
  assert.equal(await post({ email: 'x@example.com', password: 'long-enough-1' }), 500);
  assert.equal(await post({ email: 'ghost@users.sumit-labs.me', password: 'long-enough-1', data: { username: 'ghost', admin: true } }), 500);
  assert.equal((await s.api(null, 'id.free', { username: 'ghost' })).free, true, 'and the ID isn’t used up');
});

test('the owner’s ID needs the owner code, once', async () => {
  assert.equal((await s.signup('sumit', 'a-good-one-9')).reason, 'owner');
  assert.equal((await s.signup('Sumit', 'a-good-one-9', { ownerCode: 'AAAA-AAAA-AAAA-AAAA' })).reason, 'owner');
  assert.equal((await s.signup('Sumit', 'a-good-one-9', { ownerCode: ` ${OWNER_CODE.toLowerCase()} ` })).ok, true);
  const { user, access_token } = await s.signin('sumit', 'a-good-one-9');
  assert.equal(user.app_metadata.admin, true);
  assert.equal((await s.api(access_token, 'me')).me.admin, true);
  assert.equal((await s.db.query("select count(*)::int as n from app.keys where name = 'owner'")).rows[0].n, 0, 'the code is used up');
  people.Sumit = { id: user.id, token: access_token, api: (a, p) => s.api(access_token, a, p) };
});

test('a forgotten password: the recovery code works once and signs everyone else out', async () => {
  const old = people.Dev.recovery;
  assert.equal((await s.recover('dev', 'AAAA-AAAA-AAAA-AAAA', 'brand-new-pass')).reason, 'wrong');
  assert.equal((await s.recover('nobody.here', old, 'brand-new-pass')).reason, 'wrong', 'an unknown ID sounds the same');
  assert.equal((await s.recover('dev', old, 'short')).reason, 'password');
  const r = await s.recover('DEV', old.toLowerCase().replaceAll('-', ' '), 'brand-new-pass');
  assert.equal(r.ok, true);
  assert.notEqual(r.recovery, old);
  assert.equal((await s.recover('dev', old, 'another-pass-1')).reason, 'wrong', 'the old code is used up');
  assert.equal((await s.signin('dev')).error_code, 'invalid_credentials');
  const post = await fetch(`${s.url}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: s.key, 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: people.Dev.refresh }) });
  assert.equal(post.status, 400, 'the session from before has ended');
  people.Dev.token = (await s.signin('dev', 'brand-new-pass')).access_token;
  for (let i = 0; i < 12; i++) await s.recover('chitra', 'AAAA-AAAA-AAAA-AAAA', 'brand-new-pass');
  assert.equal((await s.recover('chitra', people.Chitra.recovery, 'brand-new-pass')).reason, 'slow_down', 'guessing stops after a dozen tries');
  const she = await s.post('/functions/v1/account', { action: 'recover', username: 'chitra', code: people.Chitra.recovery, password: 'chitra-pass-1' }, { 'x-test-address': '198.51.100.8' });
  assert.equal(she.ok, true, 'but a stranger’s guesses don’t lock Chitra herself out');
  people.Chitra.recovery = she.recovery;
  people.Chitra.token = (await s.signin('chitra')).access_token;
});

const room = crypto.randomUUID(), other = crypto.randomUUID();
const song = (title, author = 'Somebody') => ({ src: 'audius', ref: title, title, author, art: `https://art/${title}.jpg`, duration: 200 });
const msg = (id, u, at, text, more = {}) => ({ id, u: people[u].id, at: min(at), text, ...more });
test('the live server saves rooms, and only the live server can', async () => {
  const { Asha, Bilal, Chitra } = people;
  const first = { at: min(10), rooms: [{ id: room, code: 'ABC234', name: 'Asha’s room', owner: Asha.id, created: min(0), here: [{ u: Asha.id, came: min(0) }, { u: Bilal.id, came: min(6) }],
    entered: [{ u: Asha.id, since: min(0), at: min(0) }, { u: Bilal.id, since: min(5), at: min(6) }],
    messages: [msg('m1', 'Asha', 1, 'nobody else is here yet'), msg('m2', 'Asha', 5, 'hello Bilal'), msg('m3', 'Bilal', 7, '100% this_song', { re: 'm2', pin: { t: 12, key: 'k', title: 'One' } })],
    plays: [{ id: 'p1', u: Asha.id, at: min(2), song: song('One') }, { id: 'p2', u: Bilal.id, at: min(8), song: song('Two') }] }] };
  assert.equal((await s.record(first, 'wrong key')).code, '42501');
  assert.equal((await s.record(first, null)).code, '42501');
  assert.deepEqual((await s.record(first)).out, []);
  await s.record(first); // the same batch again, because the answer got lost
  await s.record({ at: min(20), rooms: [{ id: room, code: 'ABC234', name: 'Friday night', owner: Asha.id, created: min(0), here: [{ u: Asha.id, came: min(0) }, { u: Chitra.id, came: min(16) }],
    entered: [{ u: Chitra.id, since: min(15), at: min(16) }], left: [{ u: Bilal.id, came: min(6), at: min(12) }],
    messages: [msg('m4', 'Asha', 13, 'Bilal has gone'), msg('m5', 'Chitra', 17, 'hi from Chitra')], reactions: { m3: { '❤️': 2 } }, plays: [{ id: 'p3', u: null, at: min(14), song: song('Three') }] }] });
  await s.record({ at: min(20), rooms: [{ id: other, code: 'XYZ789', name: 'Someone else’s', owner: Chitra.id, created: min(18), here: [{ u: Chitra.id, came: min(18) }], entered: [{ u: Chitra.id, since: min(18), at: min(18) }], messages: [msg('x1', 'Chitra', 19, 'private')] }] });
  const n = (await s.db.query('select (select count(*)::int from app.messages) m, (select count(*)::int from app.plays) p, (select count(*)::int from app.visits) v')).rows[0];
  assert.deepEqual(n, { m: 6, p: 3, v: 4 }, 'nothing twice');
});

test('people read what they could see at the time, and nothing else', async () => {
  const texts = async (who, p = { room }) => (await people[who].api('history.chat', p)).messages.map(m => m.text);
  assert.deepEqual(await texts('Asha'), ['hi from Chitra', 'Bilal has gone', '100% this_song', 'hello Bilal', 'nobody else is here yet']);
  assert.deepEqual(await texts('Bilal'), ['100% this_song', 'hello Bilal'], 'from the messages he was shown to the moment he left');
  assert.deepEqual(await texts('Chitra'), ['hi from Chitra']);
  assert.deepEqual(await texts('Dev'), [], 'someone who was never there');
  assert.deepEqual(await texts('Bilal', { room: other }), []);
  assert.equal((await people.Dev.api('history.room', { room })).reason, 'gone');
  assert.deepEqual((await people.Bilal.api('history.songs', { room })).songs.map(x => [x.song.title, x.by]), [['Two', 'Bilal K']]);
  assert.deepEqual((await people.Asha.api('history.songs')).songs.map(x => x.song.title), ['Three', 'Two', 'One']);
  const { rooms } = await people.Asha.api('history.rooms');
  assert.deepEqual(rooms.map(r => [r.name, r.mine, r.messages, r.songs, r.count, r.people.map(p => p.user)]), [['Friday night', true, 5, 3, 3, ['Bilal', 'Chitra']]]);
  assert.deepEqual((await people.Bilal.api('history.rooms')).rooms[0].people.map(p => p.user), ['Asha'], 'Chitra came after he left');
  const m3 = (await people.Asha.api('history.chat', { room })).messages.find(m => m.id === 'm3');
  assert.deepEqual([m3.reply, m3.pin.t, m3.reactions, m3.user, m3.mine], [{ name: 'Asha K', text: 'hello Bilal' }, 12, { '❤️': 2 }, 'Bilal', false]);
});

test('coming back later doesn’t show what was said in between', async () => {
  const { Asha, Bilal } = people;
  await s.record({ at: min(41), rooms: [{ id: room, code: 'ABC234', name: 'Friday night', owner: Asha.id, created: min(0), here: [{ u: Asha.id, came: min(0) }, { u: Bilal.id, came: min(40) }], entered: [{ u: Bilal.id, since: min(39), at: min(40) }], messages: [msg('m6', 'Asha', 39, 'just before'), msg('m7', 'Bilal', 41, 'back again')] }] });
  assert.deepEqual((await Bilal.api('history.chat', { room })).messages.map(m => m.id), ['m7', 'm6', 'm3', 'm2']);
});

test('finding something, with characters that mean something to the database', async () => {
  const find = async (who, q) => (await people[who].api('history.chat', { q })).messages.map(m => m.id);
  assert.deepEqual(await find('Asha', '100%'), ['m3']);
  assert.deepEqual(await find('Asha', 's_s'), ['m3']);
  assert.deepEqual(await find('Asha', '%'), ['m3'], 'a percent sign is just a percent sign');
  assert.deepEqual(await find('Asha', "'; drop table app.messages; --"), []);
  assert.deepEqual(await find('Bilal', 'nobody else'), []);
  assert.deepEqual((await people.Asha.api('history.songs', { q: 'tWO' })).songs.map(x => x.id), ['p2']);
});

test('long rooms come in pages, with nothing missing or twice', async () => {
  const { Dev } = people, id = crypto.randomUUID();
  await s.record({ at: min(50), rooms: [{ id, code: 'LONG23', name: 'Long', owner: Dev.id, created: min(0), here: [{ u: Dev.id, came: min(0) }], entered: [{ u: Dev.id, since: min(0), at: min(0) }],
    messages: Array.from({ length: 150 }, (_, i) => ({ id: `long${String(i).padStart(3, '0')}`, u: Dev.id, at: min(1) + Math.floor(i / 4), text: `line ${i}` })) }] });
  const seen = [];
  let p = { room: id };
  for (let i = 0; i < 5; i++) {
    const { messages, more } = await Dev.api('history.chat', p);
    seen.push(...messages.map(m => m.id));
    if (!more) break;
    p = { room: id, before: messages.at(-1).at, before_id: messages.at(-1).id };
  }
  assert.equal(seen.length, 150);
  assert.equal(new Set(seen).size, 150);
  assert.deepEqual(seen, [...seen].sort().reverse());
});

test('blocking and reporting', async () => {
  const { Asha, Bilal } = people;
  assert.deepEqual((await Asha.api('block', { user: 'bilal' })).blocked.map(b => b.user), ['Bilal']);
  assert.ok(!(await Asha.api('history.chat', { room })).messages.some(m => m.user === 'Bilal'), 'his messages are gone from her history');
  assert.equal((await Asha.api('block', { user: 'asha' })).reason, 'self');
  assert.deepEqual((await Asha.api('unblock', { user: 'Bilal' })).blocked, []);
  assert.equal((await Bilal.api('report', { message_id: 'm1', reason: 'rude' })).reason, 'gone', 'he never saw it');
  assert.equal((await Bilal.api('report', { message_id: 'm2', reason: 'rude', note: 'not nice' })).ok, true);
  await s.record({ at: min(45), rooms: [{ id: room, code: 'ABC234', name: 'Friday night', owner: Asha.id, created: min(0) }],
    reports: [{ by: Asha.id, kind: 'person', about: 'Bilal', room, reason: 'nonsense', note: 'x'.repeat(900) }, { by: crypto.randomUUID(), kind: 'person', about: 'Bilal' }] });
  assert.equal((await Asha.api('admin.reports')).reason, 'not_admin');
  const { reports } = await people.Sumit.api('admin.reports');
  const old = reports.find(r => r.kind === 'message'), person = reports.find(r => r.kind === 'person');
  assert.equal(reports.length, 2);
  assert.deepEqual([old.by, old.about, old.reason, old.note, old.message, old.kept, old.code], ['Bilal', 'Asha', 'rude', 'not nice', 'hello Bilal', true, 'ABC234']);
  assert.deepEqual([person.by, person.about, person.reason, person.note.length], ['Asha', 'Bilal', 'other', 500]);
});

test('the same batch twice: no second report, and what was deleted stays deleted', async () => {
  const { Dev, Sumit } = people, id = crypto.randomUUID();
  const batch = { at: min(46), rooms: [{ id, code: 'TWICE2', name: 'Twice', owner: Dev.id, created: min(45), here: [{ u: Dev.id, came: min(45) }], entered: [{ u: Dev.id, since: min(45), at: min(45) }], messages: [msg('t1', 'Dev', 45, 'said once')] }],
    reports: [{ ref: 'one-report', by: Dev.id, kind: 'person', about: 'Bilal', room: id, reason: 'spam' }] };
  await s.record(batch);
  await s.record(batch); // its answer got lost, so it was sent again
  const mine = (await Sumit.api('admin.reports')).reports.filter(r => r.by === 'Dev');
  assert.equal(mine.length, 1);
  await Sumit.api('admin.report.done', { id: mine[0].id });
  // Another copy of the live server takes the message out of the room before the copy that heard it has saved it.
  await s.record({ at: min(47), rooms: [{ id, code: 'TWICE2', name: 'Twice', owner: Dev.id, created: min(45), removed: ['t2'] }] });
  await s.record({ at: min(47), rooms: [{ id, code: 'TWICE2', name: 'Twice', owner: Dev.id, created: min(45), messages: [msg('t2', 'Dev', 46, 'taken back at once')] }] });
  assert.deepEqual((await Dev.api('history.chat', { room: id })).messages.map(m => m.text), ['said once']);
  await Dev.api('history.forget', { room: id });
});

test('the contact page: anyone can write, within reason', async () => {
  assert.equal((await s.api(null, 'contact', { text: 'hi' })).reason, 'short');
  assert.equal((await s.api(null, 'contact', { text: 'I forgot my password and lost my code', reply: 'me@example.com' })).ok, true);
  assert.equal((await people.Asha.api('contact', { text: 'Please add my city’s radio station' })).ok, true);
  const { reports } = await people.Sumit.api('admin.reports'), mail = reports.filter(r => r.kind === 'contact');
  assert.deepEqual(mail.map(m => [m.by, m.note, m.message]), [['Asha', '', 'Please add my city’s radio station'], [null, 'me@example.com', 'I forgot my password and lost my code']]);
  for (const m of mail) await people.Sumit.api('admin.report.done', { id: m.id });
  for (let i = 0; i < 12; i++) await s.api(null, 'contact', { text: `flood ${i}` });
  assert.equal((await s.api(null, 'contact', { text: 'one more' })).reason, 'slow_down');
  const write = (address, claim) => s.post('/rest/v1/rpc/api', { action: 'contact', args: { text: 'flood from elsewhere' } }, { 'x-test-address': address, 'x-forwarded-for': claim });
  const answers = [];
  for (let i = 0; i < 12; i++) answers.push((await write('198.51.100.7', `203.0.113.${i}`)).ok);
  assert.equal(answers.filter(Boolean).length, 10, 'a made-up address doesn’t help');
  await s.db.query("insert into app.tries (kind, who) select 'contact', app.hash(app.setting('pepper') || 'everyone') from generate_series(1, 300)");
  assert.equal((await write('198.51.100.9')).reason, 'slow_down', 'strangers have used up their share for today');
  assert.equal((await people.Asha.api('contact', { text: 'I can still write' })).ok, true, 'people with an account have their own');
  await s.db.query("delete from app.reports where message = 'I can still write'");
  await s.db.query("delete from app.reports where message like 'flood%'");
});

test('the admin: numbers, people, deleting a message, closing a report', async () => {
  const { Sumit } = people;
  const { stats } = await Sumit.api('admin.stats');
  assert.equal(stats.people, 6);
  assert.equal(stats.reports, 2);
  assert.equal(stats.days.length, 14);
  assert.ok(stats.bytes > 1e6);
  assert.deepEqual((await Sumit.api('admin.people', { q: 'ash' })).people.map(p => p.user), ['Asha']);
  assert.equal((await Sumit.api('admin.person', { user: 'ASHA' })).person.messages, 4);
  assert.ok((await Sumit.api('admin.rooms')).rooms.some(r => r.code === 'ABC234' && r.owner === 'Asha' && r.people === 3));
  const { reports: [r] } = await Sumit.api('admin.reports');
  assert.equal((await Sumit.api('admin.message.delete', { id: 'm2', why: 'rude' })).ok, true);
  assert.equal((await Sumit.api('admin.message.delete', { id: 'm2' })).reason, 'gone');
  for (let i = 0; i < 45; i++) { await s.db.query("insert into app.messages (id, room_id, user_id, at, text) values ($1, $2, $3, now(), 'x')", [`del${i}`, room, people.Asha.id]); await Sumit.api('admin.message.delete', { id: `del${i}` }); }
  const { removed, heard } = await s.record({ rooms: [], start: true });
  assert.equal(removed.filter(id => /^(m2|del\d+)$/.test(id)).length, 46, 'the live server hears of every one');
  assert.deepEqual(removed.slice(0, 2), ['del44', 'del43'], 'the newest first');
  await s.db.query("update app.removed set at = now() - interval '5 minutes'");
  await Sumit.api('admin.message.delete', { id: 'm3' });
  assert.deepEqual((await s.record({ rooms: [], heard })).removed, ['m3'], 'and from then on only of new ones');
  assert.equal((await Sumit.api('admin.report.done', { id: r.id, outcome: 'spoke to them' })).ok, true);
  assert.equal((await Sumit.api('admin.report.done', { id: r.id })).reason, 'gone');
  assert.equal((await Sumit.api('admin.reports', { done: true })).reports.find(x => x.id === r.id).outcome, 'spoke to them');
});

test('suspending someone: signed out, turned away, taken out of the room, and back again', async () => {
  const { Sumit, Bilal, Asha } = people;
  assert.equal((await Sumit.api('admin.suspend', { user: 'sumit' })).reason, 'admin');
  assert.equal((await Sumit.api('admin.suspend', { user: 'bilal', why: 'kept being rude' })).ok, true);
  assert.match((await Bilal.api('me')).error, /suspended.*kept being rude/);
  assert.equal((await Bilal.api('history.chat', { room })).reason, 'suspended');
  assert.equal((await s.signin('bilal')).error_code, 'user_banned');
  const { out } = await s.record({ rooms: [{ id: room, code: 'ABC234', name: 'x', here: [{ u: Asha.id, came: min(0) }, { u: Bilal.id, came: min(40) }] }] });
  assert.deepEqual(out, [Bilal.id]);
  assert.equal((await Sumit.api('admin.unsuspend', { user: 'bilal' })).ok, true);
  assert.ok((await s.signin('bilal')).access_token);
  const { recovery } = await Sumit.api('admin.code', { user: 'bilal' });
  assert.equal((await s.recover('bilal', recovery, 'from-the-admin-1')).ok, true, 'a new recovery code from the admin');
});

test('the big steps need the password again', async () => {
  const { user, refresh_token: refresh } = await s.signin('asha');
  await s.hourAgo(user.id);
  const post = await fetch(`${s.url}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: s.key, 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: refresh }) });
  const { access_token } = await post.json();
  assert.equal((await s.api(access_token, 'me')).ok, true);
  assert.equal((await s.api(access_token, 'delete')).reason, 'password', 'a refreshed session is not a fresh sign-in');
  assert.equal((await s.api(access_token, 'code.new')).reason, 'password');
  const { access_token: fresh } = await s.signin('asha');
  assert.match((await s.api(fresh, 'code.new')).recovery, /^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);
});

test('taking everything along, and deleting an account with everything in it', async () => {
  const { Asha } = people;
  await Asha.api('library.save', { data: { liked: [song('One')], playlists: [], history: [] } });
  assert.equal((await Asha.api('library')).data.liked[0].title, 'One');
  const { data } = await Asha.api('export');
  assert.deepEqual([data.account.user, data.rooms.length, data.library.liked.length, data.messages.some(m => m.text === 'Bilal has gone')], ['Asha', 1, 1, true]);
  assert.equal((await Asha.api('delete')).ok, true);
  const left = (await s.db.query(`select (select count(*)::int from app.profiles where username = 'Asha') profile, (select count(*)::int from auth.users where id = $1) usr, (select count(*)::int from app.messages where user_id = $1) messages,
    (select count(*)::int from app.library where user_id = $1) library, (select count(*)::int from app.visits where user_id = $1) visits, (select count(*)::int from auth.sessions where user_id = $1) sessions,
    (select count(*)::int from app.plays where user_id = $1) plays, (select count(*)::int from app.rooms where owner = $1) rooms`, [Asha.id])).rows[0];
  assert.deepEqual(Object.values(left), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal((await Asha.api('me')).reason, 'sign_in', 'her old token opens nothing');
  assert.equal((await s.api(null, 'id.free', { username: 'asha' })).free, true);
  assert.deepEqual((await s.record({ rooms: [{ id: room, code: 'ABC234', name: 'x', here: [{ u: Asha.id, came: min(0) }] }] })).out, [Asha.id], 'and the live server hears she has gone');
});

test('forgetting a room, or everything', async () => {
  const { Chitra } = people;
  assert.equal((await Chitra.api('history.rooms')).rooms.length, 2);
  await Chitra.api('history.forget', { room: other });
  assert.deepEqual((await Chitra.api('history.rooms')).rooms.map(r => r.id), [room]);
  await Chitra.api('history.clear');
  assert.deepEqual((await Chitra.api('history.rooms')).rooms, []);
});

test('after a year it’s gone', async () => {
  const { Dev } = people, id = crypto.randomUUID(), then = Date.now() - 366 * 86400_000;
  await s.record({ at: then, rooms: [{ id, code: 'OLDEST', name: 'Last year', owner: Dev.id, created: then, here: [{ u: Dev.id, came: then }], entered: [{ u: Dev.id, since: then, at: then }], messages: [{ id: 'old1', u: Dev.id, at: then, text: 'ages ago' }], plays: [{ id: 'oldp', u: Dev.id, at: then, song: song('Old') }] }] });
  const count = async () => (await s.db.query("select (select count(*)::int from app.messages where id = 'old1') m, (select count(*)::int from app.plays where id = 'oldp') p, (select count(*)::int from app.rooms where id = $1) r, (select count(*)::int from app.messages where id like 'long%') l", [id])).rows[0];
  assert.deepEqual(await count(), { m: 1, p: 1, r: 1, l: 150 });
  await s.db.query('select app.clean()');
  assert.deepEqual(await count(), { m: 0, p: 0, r: 0, l: 150 }, 'and what’s newer stays');
});

test('who was there: only people who were in the room at the same time', async () => {
  const { Bilal, Chitra, Dev } = people, id = crypto.randomUUID();
  const save = (at, more) => s.record({ at: min(at), rooms: [{ id, code: 'MEET23', name: 'Passing by', owner: Dev.id, created: min(0), ...more }] });
  await save(10, { here: [{ u: Dev.id, came: min(0) }], entered: [{ u: Dev.id, since: min(0), at: min(0) }, { u: Bilal.id, since: min(0), at: min(2) }], left: [{ u: Bilal.id, came: min(2), at: min(6) }], messages: [msg('w1', 'Dev', 1, 'welcome')] });
  // Chitra comes half an hour after Bilal left. She's shown the older messages, so what she may read begins with them.
  await save(40, { here: [{ u: Dev.id, came: min(0) }, { u: Chitra.id, came: min(36) }], entered: [{ u: Chitra.id, since: min(0), at: min(36) }] });
  const met = async who => { const a = await people[who].api('history.room', { room: id }), b = (await people[who].api('history.rooms')).rooms.find(r => r.id === id); assert.equal(b.count, a.room.people.length); return a.room.people.map(x => x.user).sort(); };
  assert.deepEqual(await met('Dev'), ['Bilal', 'Chitra', 'Dev']);
  assert.deepEqual(await met('Bilal'), ['Bilal', 'Dev'], 'she came after he had gone');
  assert.deepEqual(await met('Chitra'), ['Chitra', 'Dev']);
  assert.deepEqual((await Chitra.api('history.chat', { room: id })).messages.map(m => m.text), ['welcome'], 'she still has the messages she was shown');
});

test('batches may come late, twice and in any order: people can read what they saw, and nothing from while they were away', async () => {
  let seed = 5;
  const any = n => (seed = (seed * 48271) % 2147483647) % n, ids = ['Bilal', 'Chitra', 'Dev'].map(n => people[n].id), GAP = 120_000, wrong = [];
  for (let round = 0; round < 60; round++) {
    const id = crypto.randomUUID(), end = 40 * 60_000, at = x => T0 + x, times = new Set();
    const when = (from, to) => { for (;;) { const x = from + any(to - from); if (!times.has(x)) { times.add(x); return x; } } }; // a room's clock never shows the same moment twice
    // Visits, some of them on two devices at once, and messages by whoever is there. Whoever comes in is shown the last three.
    const stays = Array.from({ length: 3 + any(6) }, () => { const came = when(0, end - 60_000); return { u: ids[any(3)], came, left: any(4) ? when(came + 1, end) : null }; });
    const messages = Array.from({ length: 30 }, (_, i) => { const t = when(0, end), by = stays.find(x => x.came < t && (x.left ?? end) > t); return by && { id: `r${round}-${i}`, u: by.u, at: t, text: 'x' }; }).filter(Boolean).sort((a, b) => a.at - b.at);
    for (const x of stays) x.since = Math.min(x.came, messages.filter(m => m.at < x.came).slice(-3)[0]?.at ?? end);
    // The live server saves now and then. When there are two of it, each has its own people and messages.
    const n = 1 + round % 2, copies = Array.from({ length: n }, (_, copy) => {
      const mine = list => list.filter((_, i) => i % n === copy), cuts = [...Array.from({ length: 1 + any(5) }, () => when(1, end)), end].sort((x, y) => x - y);
      return cuts.map((to, i) => {
        const now = x => x > (i ? cuts[i - 1] : -1) && x <= to;
        return { id, code: 'ORDER2', name: `Room at ${to}`, created: at(0), at: at(to), here: mine(stays).filter(x => x.came <= to && (x.left ?? end + 1) > to).map(x => ({ u: x.u, came: at(x.came) })),
          entered: mine(stays).filter(x => now(x.came)).map(x => ({ u: x.u, since: at(x.since), at: at(x.came) })), left: mine(stays).filter(x => x.left && now(x.left)).map(x => ({ u: x.u, came: at(x.came), at: at(x.left) })), messages: mine(messages).filter(m => now(m.at)).map(m => ({ ...m, at: at(m.at) })) };
      });
    });
    // What one server saves arrives in order, maybe twice. Between two there is no order: what one couldn't save before it died comes much later.
    for (let sent = []; copies.some(c => c.length);) {
      const from = copies.filter(c => c.length), b = sent.length && !any(4) ? sent[any(sent.length)] : from[any(from.length)].shift(), a = await s.record({ at: b.at, rooms: [b] });
      assert.ok(a.ok, JSON.stringify(a));
      sent = [...sent, b];
    }
    const { rows } = await s.db.query('select m.id, p.id as who, app.saw(p.id, m.room_id, m.at) as saw from app.messages m cross join app.profiles p where m.room_id = $1 and p.id = any($2)', [id, ids]);
    assert.equal(rows.length, messages.length * 3);
    for (const { id: m, who, saw } of rows) {
      const t = messages.find(x => x.id === m).at, mine = stays.filter(x => x.u === who), until = x => x.left ?? end;
      const must = mine.some(x => x.since <= t && t <= until(x)), may = must || mine.some(x => until(x) < t && mine.some(y => y.since > t && y.since - until(x) <= GAP)); // coming back within two minutes counts as staying
      if (saw ? !may : must) wrong.push(`${saw ? 'reads what they never saw' : 'can’t read what they saw'}: round ${round}, ${m}`);
    }
    assert.equal((await s.db.query('select name from app.rooms where id = $1', [id])).rows[0].name, `Room at ${end}`, 'the newest name counts, not the last to arrive');
  }
  assert.deepEqual(wrong.slice(0, 9), []);
});

test('history shows exactly what somebody saw, page by page, everything once', async () => {
  for (const who of ['Bilal', 'Chitra', 'Dev']) for (const [what, table, by] of [['chat', 'messages', 'and not exists (select 1 from app.blocks b where b.user_id = $1 and b.blocked = x.user_id)'], ['songs', 'plays', '']]) {
    const should = (await s.db.query(`select x.id from app.${table} x where app.saw($1, x.room_id, x.at) ${by} order by x.at desc, x.id desc`, [people[who].id])).rows.map(r => r.id), got = [];
    for (let last = null, more = true; more;) {
      const r = await people[who].api(`history.${what}`, last ? { before: last.at, before_id: last.id } : {}), page = r.messages || r.songs;
      got.push(...page.map(x => x.id));
      last = page.at(-1); ({ more } = r);
    }
    assert.deepEqual(got, should, `${who}’s ${what}`);
    if (what === 'chat') assert.ok(got.length > 300, 'enough for several pages');
  }
});

test('a page of history doesn’t take longer because there’s a lot of history', async () => {
  const { Dev } = people, ids = [];
  await s.db.query(`with r as (insert into app.rooms (id, code, name, owner, created_at, last_at) select gen_random_uuid(), 'LONG' || i, 'Evening', $1, now() - i * interval '1 day', now() - i * interval '20 hours' from generate_series(1, 40) i returning id, created_at, last_at),
    v as (insert into app.visits (room_id, user_id, since, came_at, last_at) select id, $1, created_at, created_at, last_at from r)
    insert into app.messages (id, room_id, user_id, at, text) select left(md5(r.id::text || k), 20), r.id, $1, r.created_at + k * interval '5 seconds', 'message ' || k from r cross join generate_series(1, 500) k`, [Dev.id]);
  const best = async fn => { let ms = Infinity; for (let i = 0; i < 4; i++) { const t0 = performance.now(); await fn(); ms = Math.min(ms, performance.now() - t0); } return ms; };
  const all = await best(() => s.db.query('select count(*) from app.messages m where app.saw($1, m.room_id, m.at)', [Dev.id]));
  for (const p of [{}, { before: Date.now() - 20 * 86400_000 }]) {
    const page = await best(async () => ids.push((await Dev.api('history.chat', p)).messages.length));
    assert.ok(page < all / 4, `one page took ${page.toFixed(0)} ms, going through everything ${all.toFixed(0)} ms`);
  }
  assert.deepEqual([...new Set(ids)], [60]);
  await s.db.query("delete from app.rooms where code like 'LONG%'");
});

test('the tables have no other way in', async () => {
  for (const role of ['anon', 'authenticated']) {
    for (const sql of ['select * from app.messages', 'select * from app.profiles', 'select * from app.recovery', 'insert into app.keys values (\'live\', \'x\')', 'select app.me(null)', 'select app.new_code(gen_random_uuid())', 'select app.admin(null, \'admin.stats\', \'{}\')', 'select app.clean()', 'select public.account(\'recover.done\', \'{}\')', 'select app.account(\'recover.done\', \'{}\')']) {
      await assert.rejects(s.db.transaction(async tx => { await tx.query("select set_config('role', $1, true)", [role]); await tx.query(sql); }), /permission denied/, `${role}: ${sql}`);
    }
  }
  await assert.rejects(s.db.transaction(async tx => { await tx.query("select set_config('role', 'authenticated', true)"); await tx.query("select public.record('x', '{}')"); }), /permission denied/);
  // Every function is open to everyone until somebody closes it, so a new one is easy to forget.
  const doors = async role => (await s.db.query("select n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app', 'public') and has_function_privilege($1, p.oid, 'execute') order by 1", [role])).rows.map(r => r.name);
  assert.deepEqual(await doors('anon'), ['app.api', 'app.record', 'public.api', 'public.record']);
  assert.deepEqual(await doors('authenticated'), ['app.api', 'public.api']);
  const open = (await s.db.query("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app' and relkind = 'r' and not relrowsecurity")).rows;
  assert.deepEqual(open, []);
});

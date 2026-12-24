// A backup is worth something once it has been brought back. This does what supabase/README.md says under "Backups", on the
// genuine Supabase: save everything, start over with an empty project, bring it back. Part of npm run test:supabase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { OWNER_CODE, startSupabase } from './pretend-supabase.mjs';
import { until } from './helpers.mjs';

const { database, dir, cli } = JSON.parse(process.env.REAL_SUPABASE || '{}');
const supabase = (...args) => execFileSync(cli[0], [...cli.slice(1), ...args, '--workdir', dir], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });

test('everything comes back from a backup', { skip: !dir && 'only with npm run test:supabase' }, async t => {
  const s = await startSupabase(), now = Date.now();
  t.after(() => s.stop());
  const { recovery } = await s.signup('Asha'), asha = await s.signin('asha'), u = asha.user.id;
  for (const [name, more] of [['Bilal'], ['Sumit', { ownerCode: OWNER_CODE }]]) assert.ok((await s.signup(name, undefined, more)).ok);
  const decide = async () => s.api((await s.signin('sumit')).access_token, 'admin.room.closed', { code: 'BACKUP', why: 'spam' });
  await s.record({ at: now, rooms: [{ id: crypto.randomUUID(), code: 'BACKUP', name: 'शाम के गाने 🎶', owner: u, created: now - 9000, here: [{ u, came: now - 9000 }], entered: [{ u, since: now - 9000, at: now - 9000 }],
    messages: [{ id: 'm1', u, at: now - 7000, text: 'it’s “quoted”; -- and\ttabbed\n\\. ❤️' }], plays: [{ id: 'p1', u, at: now - 6000, song: { src: 'audius', ref: 'One', title: 'One', author: 'Somebody', duration: 200 } }] }] });
  assert.ok((await s.api(asha.access_token, 'block', { user: 'Bilal' })).ok);
  assert.ok((await decide()).ok);
  const seen = async token => { const { data } = await s.api(token, 'export'); delete data.account.lastSeen; return data; };
  const rights = async () => (await s.db.query(`select p.oid::regprocedure::text as name, array(select r from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute')) as who
    from pg_proc p where p.pronamespace in ('app'::regnamespace, 'public'::regnamespace) order by 1`)).rows;
  const before = await seen(asha.access_token), allowed = await rights();
  assert.deepEqual([before.rooms.length, before.messages.length, before.songsYouAdded.length, before.blocked.length], [1, 1, 1, 1]);

  const file = path.join(dir, 'backup.sql');
  t.after(() => rmSync(file, { force: true }));
  supabase('db', 'dump', `--remote=${database}`, '-f', file, '--data-only', '--use-copy', '--schema', 'app,auth');
  supabase('db', 'reset', '--yes');
  await until(async () => (await s.db.query('select count(*)::int as n from auth.users').catch(() => null))?.rows[0].n === 0, { what: 'an empty project, with only our tables' });
  execFileSync('psql', [database, '-X', '-q', '--single-transaction', '-v', 'ON_ERROR_STOP=1', '-c', 'truncate app.settings, app.words', '-f', file], { stdio: ['ignore', 'pipe', 'inherit'] });

  const again = await until(async () => { const r = await s.signin('asha').catch(() => null); return r?.access_token && r; }, { what: 'Asha to sign in with her old password' });
  assert.deepEqual(await seen(again.access_token), before);
  assert.deepEqual(await rights(), allowed);
  assert.equal((await s.signup('Bilal')).reason, 'taken');
  assert.ok((await s.signup('Chitra')).ok, 'new people can join');
  assert.equal((await s.post('/auth/v1/signup', { email: 'mallory@users.sumit-labs.me', password: 'something-long-1' })).access_token, undefined, 'but only through our own door');
  assert.ok((await s.recover('Asha', recovery, 'a-new-one-99')).ok, 'her recovery code still counts');
  assert.ok((await s.record({})).ok, 'the live server’s key too');
  assert.ok((await decide()).ok, 'the admin is still the admin, and numbers go on counting where they were');
  assert.equal((await s.db.query('select count(*)::int as n from cron.job')).rows[0].n, 1, 'and the nightly cleaning is set');
});

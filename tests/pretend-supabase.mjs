// A stand-in for a Supabase project, for tests: the project's real SQL in a real Postgres (PGlite, which runs inside
// Node), the real sign-up function, and just enough of Supabase Auth's own answers to sign in with.
// What it can't show is whether the genuine service behaves the same. For that, the same tests run against the real
// thing in Docker: npm run test:supabase (real-supabase.mjs takes this file's place).
import { PGlite } from '@electric-sql/pglite';
import crypto from 'node:crypto';
import { createServer } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { accountFunction } from '../supabase/functions/account/account.js';

// Every migration in order, except the nightly timer: that needs an extension PGlite doesn't have.
const DIR = new URL('../supabase/migrations/', import.meta.url);
const SQL = readdirSync(DIR).filter(f => f.endsWith('.sql') && !f.endsWith('_cleaning.sql')).sort().map(f => readFileSync(new URL(f, DIR), 'utf8'));
const AUTH = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role auth_admin nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, encrypted_password text, raw_app_meta_data jsonb, raw_user_meta_data jsonb, banned_until timestamptz, created_at timestamptz default now());
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade, refresh text, signed_in timestamptz default now());
  create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role, auth_admin;
  grant all on all tables in schema auth to auth_admin;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;
export const PUBLISHABLE = 'sb_publishable_test', SECRET = 'sb_secret_test', LIVE_KEY = 'live-server-key-for-tests', OWNER_CODE = 'TEST-OWNE-RCOD-E234';
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');

/** Everything a test needs from a Supabase project, pretended or genuine. */
export async function startSupabase(port) {
  const s = process.env.REAL_SUPABASE ? await (await import('./real-supabase.mjs')).start() : await pretend(port);
  return { ...s, ...people(s) };
}

/** Before the first test: the live server's key, and the owner's user ID and code. */
export const SETTINGS = [
  ["insert into app.keys (name, hash) values ('live', $1), ('owner', $2)", [sha(LIVE_KEY), sha(OWNER_CODE.replaceAll('-', ''))]],
  ["insert into app.settings values ('owner_id', 'sumit') on conflict do nothing", []],
];

/** Makes tokens like Supabase Auth's, for whoever holds its private key. */
export const signer = (url, kid, privateKey) => (u, session, signedIn, life = 3600) => {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'ES256', kid, typ: 'JWT' })}.${b64({ iss: `${url}/auth/v1`, sub: u.id, aud: 'authenticated', exp: now + life, iat: now, email: u.email, app_metadata: u.raw_app_meta_data, user_metadata: {}, role: 'authenticated', aal: 'aal1', amr: [{ method: 'password', timestamp: Math.floor(new Date(signedIn).getTime() / 1000) }], session_id: session, is_anonymous: false })}`;
  return `${body}.${crypto.sign('sha256', Buffer.from(body), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
};

async function pretend(port) {
  const db = new PGlite();
  await db.exec(AUTH);
  for (const file of SQL) await db.exec(file);
  for (const [sql, values] of SETTINGS) await db.query(sql, values);

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const kid = crypto.randomUUID(), jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' };
  const url = `http://localhost:${port}`, state = { down: false };
  const token = signer(url, kid, privateKey);
  const claimsOf = req => {
    const t = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
    if (!t || !t.includes('.')) return null;
    const [h, p, s] = t.split('.');
    if (!crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))) return 'bad';
    const c = JSON.parse(Buffer.from(p, 'base64url'));
    return c.exp * 1000 > Date.now() ? c : 'bad';
  };
  /** Runs one of the database's doors the way Supabase's API does: as the caller's role, with their token's claims. */
  const rpc = (fn, args, { role = 'anon', claims = null, headers = {} } = {}) => db.transaction(async tx => {
    await tx.query("select set_config('request.headers', $1, true)", [JSON.stringify(headers)]);
    await tx.query("select set_config('request.jwt.claims', $1, true)", [claims ? JSON.stringify(claims) : '']);
    await tx.query("select set_config('role', $1, true)", [role]);
    const names = Object.keys(args);
    const { rows } = await tx.query(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as answer`, names.map(n => (typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n])));
    return rows[0].answer;
  });
  const user = async (where, value) => (await db.query(`select * from auth.users where ${where} = $1`, [value])).rows[0];
  const openSession = async u => {
    const refresh = crypto.randomBytes(9).toString('base64url');
    const { rows: [s] } = await db.query('insert into auth.sessions (user_id, refresh) values ($1, $2) returning *', [u.id, refresh]);
    return tokens(u, s);
  };
  const tokens = (u, s) => ({ access_token: token(u, s.id, s.signed_in), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: s.refresh, user: { id: u.id, email: u.email, app_metadata: u.raw_app_meta_data } });
  const err = (status, code, msg) => [status, { code: status, error_code: code, msg }];

  async function handle(req, path, query, body) {
    const key = req.headers.apikey;
    if (path === '/auth/v1/.well-known/jwks.json') return [200, { keys: [jwk] }];
    if (key !== PUBLISHABLE && key !== SECRET) return [401, { message: 'No API key found in request' }];
    const claims = claimsOf(req);
    if (claims === 'bad') return err(401, 'bad_jwt', 'invalid JWT');
    if (path.startsWith('/rest/v1/rpc/')) {
      const fn = path.slice(13);
      if (!['api', 'record', 'account'].includes(fn)) return [404, { code: 'PGRST202', message: 'Could not find the function' }];
      try { return [200, await rpc(fn, body, { role: key === SECRET ? 'service_role' : claims ? 'authenticated' : 'anon', claims, headers: passedOn(req) })]; } catch (e) { return [e.code === '42501' ? 403 : 400, { code: e.code, message: e.message }]; }
    }
    if (path === '/auth/v1/token') {
      if (query.get('grant_type') === 'password') {
        const u = await user('email', String(body.email || '').toLowerCase());
        if (!u || u.encrypted_password !== sha(String(body.password))) return err(400, 'invalid_credentials', 'Invalid login credentials');
        if (u.banned_until && new Date(u.banned_until) > Date.now()) return err(400, 'user_banned', 'User is banned');
        return [200, await openSession(u)];
      }
      const { rows: [s] } = await db.query('select * from auth.sessions where refresh = $1', [body.refresh_token]);
      if (!s) return err(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
      const u = await user('id', s.user_id);
      if (u.banned_until && new Date(u.banned_until) > Date.now()) return err(400, 'user_banned', 'User is banned');
      s.refresh = crypto.randomBytes(9).toString('base64url');
      await db.query('update auth.sessions set refresh = $2 where id = $1', [s.id, s.refresh]);
      return [200, tokens(u, s)];
    }
    if (path === '/auth/v1/signup') { // the public door Supabase has by default: our trigger must close it
      try { await db.query('insert into auth.users (email, encrypted_password, raw_app_meta_data, raw_user_meta_data) values ($1, $2, $3, $4)', [String(body.email).toLowerCase(), sha(String(body.password)), { provider: 'email' }, body.data || {}]); return [200, {}]; } catch { return err(500, 'unexpected_failure', 'Database error saving new user'); }
    }
    if (path === '/auth/v1/logout') {
      if (!claims) return err(401, 'no_authorization', 'This endpoint requires a Bearer token');
      const scope = query.get('scope') || 'global';
      await db.query(`delete from auth.sessions where user_id = $1 ${scope === 'local' ? 'and id = $2' : scope === 'others' ? 'and id <> $2' : 'and ($2::uuid is not null)'}`, [claims.sub, claims.session_id]);
      return [204, null];
    }
    if (path === '/auth/v1/user' && req.method === 'PUT') {
      if (!claims) return err(401, 'no_authorization', 'This endpoint requires a Bearer token');
      const u = await user('id', claims.sub);
      if (u.encrypted_password === sha(String(body.password))) return err(422, 'same_password', 'New password should be different from the old password.');
      await db.query('update auth.users set encrypted_password = $2 where id = $1', [u.id, sha(String(body.password))]);
      return [200, { id: u.id }];
    }
    if (path.startsWith('/auth/v1/admin/users')) {
      if (key !== SECRET) return err(401, 'not_admin', 'User not allowed');
      const id = path.split('/')[5];
      if (id) { const r = await db.query('update auth.users set encrypted_password = $2 where id = $1 returning id', [id, sha(String(body.password))]); return r.rows.length ? [200, { id }] : err(404, 'user_not_found', 'User not found'); }
      try {
        // Supabase Auth writes the row first and its marks a moment later, in the same change.
        return [200, await db.transaction(async tx => {
          await tx.query("select set_config('role', 'auth_admin', true)");
          const { rows: [u] } = await tx.query('insert into auth.users (email, encrypted_password, raw_app_meta_data) values ($1, $2, $3) returning id, email', [body.email, sha(body.password), { provider: 'email', providers: ['email'] }]);
          await tx.query('update auth.users set raw_app_meta_data = raw_app_meta_data || $2 where id = $1', [u.id, body.app_metadata || {}]);
          return u;
        })];
      } catch (e) { return e.code === '23505' ? err(422, 'email_exists', 'A user with this email address has already been registered') : err(500, 'unexpected_failure', 'Database error creating new user'); }
    }
    return [404, { message: 'not found' }];
  }

  /** What Supabase's front passes on: the visitor's own claim, with the address it saw itself behind it and in a header of its own.
   *  Tests come from one computer, so "x-test-address" says who the visitor is. */
  const passedOn = req => { const ip = req.headers['x-test-address'] || req.socket.remoteAddress; return { 'content-type': 'application/json', 'cf-connecting-ip': ip, 'x-forwarded-for': [req.headers['x-forwarded-for'], ip].filter(Boolean).join(', ') }; };
  const inside = accountFunction({ url, secretKey: SECRET });
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, url), chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': req.headers['access-control-request-headers'] || '*', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS' };
    if (state.down) { res.writeHead(540, cors); return res.end('Project paused'); }
    if (u.pathname === '/functions/v1/account') {
      const r = await inside(new Request(u, { method: req.method, headers: passedOn(req), body: req.method === 'POST' ? raw : undefined }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(await r.text());
    }
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    let out;
    try { out = await handle(req, u.pathname, u.searchParams, raw ? JSON.parse(raw) : {}); } catch (e) { out = [500, { message: e.message }]; }
    res.writeHead(out[0], { ...cors, 'content-type': 'application/json' });
    res.end(out[1] === null ? undefined : JSON.stringify(out[1]));
  });
  await new Promise(r => server.listen(port, r));
  const hourAgo = id => db.query("update auth.sessions set signed_in = now() - interval '1 hour' where user_id = $1", [id]);
  return { url, key: PUBLISHABLE, db, state, token, hourAgo, stop: async () => { server.closeAllConnections?.(); await new Promise(r => server.close(r)); await db.close(); } };
}

/** What people and the live server do, through the project's front door. */
function people({ url, key }) {
  const post = async (path, body, headers = {}) => { const r = await fetch(`${url}${path}`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return r.json().catch(() => null); };
  const made = new Map();
  /** Signs someone in by name, making the account the first time. Any name will do; the user ID is made from it. */
  async function sessionOf(name, { face = '', id: wanted = name } = {}) {
    const id = `${wanted}`.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 20).replace(/\.$/, '').padEnd(3, 'x') || `guest${made.size + 1}`;
    if (!made.has(id.toLowerCase())) { const r = await post('/functions/v1/account', { action: 'signup', username: id, password: `${id.toLowerCase()}-pass-1`, agree: true, name, face }, { 'x-test-address': `198.51.100.${(made.size % 250) + 1}` }); if (!r.ok && r.reason !== 'taken') throw new Error(r.error); made.set(id.toLowerCase(), true); }
    const t = await post('/auth/v1/token?grant_type=password', { email: `${id.toLowerCase()}@users.sumit-labs.me`, password: `${id.toLowerCase()}-pass-1` });
    return { url, id: t.user.id, user: t.user.app_metadata.username, admin: false, access: t.access_token, refresh: t.refresh_token, until: Date.now() + 3540_000 };
  }
  /** A script for a browser window: whoever opens it is signed in from the start. */
  async function signedIn(name, options) {
    const session = await sessionOf(name, options);
    return `try { localStorage.getItem('jam:account') || localStorage.setItem('jam:account', ${JSON.stringify(JSON.stringify(session))}); } catch {}`;
  }
  /** Another one: the page knows from its first line where accounts live, because online the build writes that into it (build.mjs). */
  const written = `new MutationObserver((_, o) => { const m = document.querySelector('meta[name="jam-accounts"]'); if (m) { m.content = ${JSON.stringify(`${url} ${key}`)}; o.disconnect(); } }).observe(document, { childList: true, subtree: true });`;
  return {
    post, sessionOf, signedIn, written,
    env: { SIGN_IN: 'on', SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key, SUPABASE_RECORD_KEY: LIVE_KEY },
    signup: (username, password = `${username.toLowerCase()}-pass-1`, more = {}) => post('/functions/v1/account', { action: 'signup', username, password, agree: true, ...more }),
    recover: (username, code, password) => post('/functions/v1/account', { action: 'recover', username, code, password }),
    signin: (username, password = `${username.toLowerCase()}-pass-1`) => post('/auth/v1/token?grant_type=password', { email: `${username.toLowerCase()}@users.sumit-labs.me`, password }),
    api: (accessToken, action, args = {}) => post('/rest/v1/rpc/api', { action, args }, accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    record: (batch, liveKey = LIVE_KEY) => post('/rest/v1/rpc/record', { key: liveKey, batch }),
  };
}

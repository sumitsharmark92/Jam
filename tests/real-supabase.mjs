// The genuine Supabase in place of the stand-in: its own Postgres, Auth, API and functions, in Docker (supabase.mjs starts
// them). In front stands a small door that does what Cloudflare does there, and that can be shut: "the project is paused".
import crypto from 'node:crypto';
import http from 'node:http';
import pg from 'pg';
import { SETTINGS, signer } from './pretend-supabase.mjs';

const { api, database, key, jwk, port } = JSON.parse(process.env.REAL_SUPABASE);

export async function start() {
  const url = `http://localhost:${port}`, state = { down: false }, pool = new pg.Pool({ connectionString: database, max: 4 });
  pool.on('error', () => {}); // starting over ends the connections that are open; the next question opens a new one
  // Every test file starts with an empty project. "words" and the rest of "settings" came with the tables.
  await pool.query(`do $$ declare t text; begin
    for t in select format('app.%I', tablename) from pg_tables where schemaname = 'app' and tablename not in ('words', 'settings') loop execute 'truncate ' || t || ' cascade'; end loop;
    delete from auth.users;
  end $$`);
  for (const [sql, values] of SETTINGS) await pool.query(sql, values);
  const db = {
    query: (sql, values) => pool.query(sql, values),
    transaction: async fn => {
      const c = await pool.connect();
      try { await c.query('begin'); const out = await fn(c); await c.query('commit'); return out; } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
    },
  };
  const door = http.createServer((req, res) => {
    if (state.down) { res.writeHead(540, { 'access-control-allow-origin': '*' }); return res.end('Project paused'); }
    const ip = req.headers['x-test-address'] || req.socket.remoteAddress, headers = { ...req.headers, 'cf-connecting-ip': ip, 'x-forwarded-for': [req.headers['x-forwarded-for'], ip].filter(Boolean).join(', ') };
    const on = http.request(new URL(req.url, api), { method: req.method, headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    on.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(on);
  });
  await new Promise(r => door.listen(port, r));
  return {
    url, key, db, state,
    // As if this person had typed their password an hour ago. Auth keeps the time here, and writes it in every token.
    hourAgo: id => pool.query("update auth.mfa_amr_claims set created_at = now() - interval '1 hour', updated_at = now() - interval '1 hour' where session_id in (select id from auth.sessions where user_id = $1)", [id]),
    token: signer(url, jwk.kid, crypto.createPrivateKey({ key: jwk, format: 'jwk' })),
    stop: async () => { door.closeAllConnections(); await new Promise(r => door.close(r)); await pool.end(); },
  };
}

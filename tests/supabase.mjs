// The account tests once more, on the genuine Supabase instead of the stand-in: its Postgres, Auth, API and functions run
// here in Docker, with Humtaal's tables and sign-up function. Needs Docker and psql; the first time it downloads about 2 GB.
//   npm run test:supabase                                  all of them, and Supabase's own check for open doors
//   npm run test:supabase -- tests/accounts.test.mjs       one file
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const chosen = process.argv.slice(2), files = chosen.length ? chosen : ['tests/unit/database.test.mjs', 'tests/accounts.test.mjs', 'tests/crash.test.mjs', 'tests/backup.test.mjs'];
const PORT = 4299, dir = mkdtempSync(path.join(os.tmpdir(), 'humtaal-supabase-'));
const cli = ['npx', '--yes', 'supabase@3.8.0'];
process.env.SUPABASE_TELEMETRY_DISABLED = '1';
const supabase = (args, stdio = 'inherit') => spawnSync(cli[0], [...cli.slice(1), ...args, '--workdir', dir], { stdio, encoding: 'utf8' });
let code = 1;
try {
  // Tokens are signed like in a new project online, with a key of this run's own. Whoever checks them looks at the door's address.
  const jwk = { ...crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }), kid: crypto.randomUUID(), alg: 'ES256', use: 'sig', key_ops: ['sign', 'verify'], ext: true };
  cpSync('supabase', path.join(dir, 'supabase'), { recursive: true });
  const file = path.join(dir, 'supabase/config.jsonc'), config = JSON.parse(readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  Object.assign(config, { project_id: 'humtaal-test', api: { port: 54421 }, db: { ...config.db, port: 54422, shadow_port: 54420 }, auth: { signing_keys_path: './signing_keys.json', jwt_issuer: `http://localhost:${PORT}/auth/v1` } });
  writeFileSync(file, JSON.stringify(config));
  writeFileSync(path.join(dir, 'supabase/signing_keys.json'), JSON.stringify([jwk]));
  if (supabase(['start']).status !== 0) throw new Error('Supabase didn’t start');
  const now = JSON.parse(supabase(['status', '--output-format', 'json'], ['ignore', 'pipe', 'inherit']).stdout), its = now.data ?? now;
  const env = { ...process.env, REAL_SUPABASE: JSON.stringify({ api: its.API_URL, database: its.DB_URL, key: its.PUBLISHABLE_KEY, jwk, port: PORT, dir, cli }) };
  // One file at a time: they share the project.
  code = spawnSync(process.execPath, files[0].includes('browser/') ? files : ['--test', '--test-concurrency=1', ...files], { stdio: 'inherit', env }).status;
  if (!chosen.length) for (const check of [['issues', '--type', 'security', '--severity', 'warning', '--fail-on', 'warning'], ['db', 'lint', '--schema', 'app,public', '--fail-on', 'warning']]) code ||= supabase(check).status;
} catch (e) { console.error(e.message); } finally {
  supabase(['stop', '--no-backup'], 'ignore');
  rmSync(dir, { recursive: true, force: true });
}
process.exit(code);

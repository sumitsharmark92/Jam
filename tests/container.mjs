// The Docker way of running Humtaal, for real: builds the image, starts it with its storage as docker-compose.yml says, and
// kills the server with people in a room. Docker has to bring it back, and the room with it. Needs Docker, and port 3000 free.
//   npm run test:docker
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { person, until } from './helpers.mjs';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const compose = (...args) => docker('compose', '-p', 'humtaal-test', ...args), base = 'http://localhost:3000';
const ready = () => fetch(`${base}/readyz`).then(r => r.json()).catch(() => null);
const ok = what => console.log(`  ok   ${what}`);
try {
  compose('up', '-d', '--build', '--wait');
  ok('it builds, starts, and calls itself healthy');
  const server = compose('ps', '-q', 'jamroom'), about = what => docker('inspect', '-f', `{{${what}}}`, server);
  assert.equal((await ready())?.storage, 'redis');
  assert.equal(docker('exec', server, 'id', '-un'), 'node');
  ok('it has its storage, and runs as an ordinary user');
  const page = await fetch(base);
  assert.ok(page.ok && /<title>/.test(await page.text()) && page.headers.get('content-security-policy'));
  ok('it serves the website');

  const asha = person(base, 'Asha'), bilal = person(base, 'Bilal'), { state } = await asha.create({ roomName: 'In a box' });
  assert.ok((await bilal.join(state.code)).ok);
  assert.ok((await asha.ask('chat:send', { text: 'before it died' })).ok);
  const gone = new Promise(r => asha.socket.once('disconnect', r)), t0 = Date.now();
  docker('run', '--rm', '--pid=host', 'redis:7-alpine', 'kill', '-9', about('.State.Pid')); // (“docker kill” would count as stopping it on purpose)
  await gone;
  await until(async () => (await ready())?.ok, { timeout: 30000, what: 'the server to come back' });
  const again = person(base, 'Asha', asha.clientId);
  assert.ok((await again.join(state.code)).ok);
  assert.ok(again.chat.some(m => m.text === 'before it died') && again.room.users.some(u => u.name === 'Asha' && u.role === 'owner'));
  ok(`killed with people in a room: back after ${((Date.now() - t0) / 1000).toFixed(1)} seconds, with the room`);

  const t1 = Date.now();
  docker('stop', server); // meanwhile this program can't answer anything, like a phone that lost its signal
  assert.equal(about('.State.ExitCode'), '0');
  assert.ok(Date.now() - t1 < 4000, `stopping took ${Date.now() - t1} ms`);
  ok('it stops by itself when asked to');
} catch (e) {
  console.error(`  FAIL ${e.message}\n${compose('logs', '--tail', '40')}`);
  process.exitCode = 1;
} finally { compose('down', '-v'); }
process.exit();

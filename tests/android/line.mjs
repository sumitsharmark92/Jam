// The Android app's line to the live server, tried without a phone: its own Kotlin code, on this computer, against a real server.
//   node tests/android/line.mjs      (needs what android/README.md lists for building the app)
import { spawn } from 'node:child_process';
import { person, startServer, until, wait } from '../helpers.mjs';

const server = await startServer(4401, { JAM_DROP_MS: '2000' }), asha = person(server.base, 'Asha'), bilal = person(server.base, 'Bilal'), heard = [];
bilal.socket.on('rtc:signal', x => heard.push(x));
await asha.create({ roomName: 'Film “night” 🎬' });
await bilal.join(asha.room.code);
const { ticket, id } = await asha.ask('screen:ticket');
const gradle = spawn(process.env.GRADLE || 'gradle', ['--console=plain', '-q', ':app:testTrialUnitTest', '--tests', '*LiveTest*', '--rerun'], { cwd: 'android', stdio: 'inherit', env: { ...process.env, HUMTAAL_LIVE: server.base, HUMTAAL_TICKET: ticket } });
const over = new Promise(r => gradle.once('exit', r));
let done = false;
over.then(() => { done = true; });
await until(() => done || bilal.room.sharerId === id, { what: 'the screen coming in', timeout: 300000 });
while (!done && !heard.some(x => x.data.kind === 'done')) { bilal.socket.emit('rtc:signal', { to: id, data: { kind: 'request' } }); await wait(200); }
asha.socket.emit('screen:stop');
const code = await over, kinds = [...new Set(heard.filter(x => x.from === id).map(x => x.data.kind))].join();
const fine = code === 0 && kinds === 'offer,done' && bilal.room.users.length === 2;
console.log(fine ? 'ok   the app’s own code comes in, is asked, answers, changes networks, and stops' : `FAIL (gradle ${code}, heard ${kinds || 'nothing'})`);
asha.close(); bilal.close();
await server.stop();
process.exit(fine ? 0 : 1);

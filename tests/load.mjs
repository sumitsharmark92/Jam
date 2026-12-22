// How many people can one server hold? Fills rooms with simulated people who play, pause, vote and chat,
// and measures how long it takes until everyone in the room has the change.
//   node tests/load.mjs                              100 rooms of 10 people for 30 seconds
//   node tests/load.mjs --rooms 5 --people 200       big rooms
//   node tests/load.mjs --redis redis://localhost    two server copies sharing Redis
// The simulated people run on this machine too, so a real server does better than these numbers.
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { startFakeMusic } from './fake-music.mjs';
import { person, startServer, wait } from './helpers.mjs';

const arg = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? d : Number(process.argv[i + 1]) || process.argv[i + 1]; };
const ROOMS = arg('rooms', 100), PEOPLE = arg('people', 10), SECONDS = arg('seconds', 30), REDIS = arg('redis', '');
const quantile = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
const line = (name, list) => console.log(`  ${name.padEnd(34)} middle ${quantile(list, 0.5).toFixed(0).padStart(4)} ms   95% ${quantile(list, 0.95).toFixed(0).padStart(4)} ms   99% ${quantile(list, 0.99).toFixed(0).padStart(4)} ms   (${list.length})`);
/** CPU seconds a process has used so far, from the system. */
const cpuOf = pid => { try { const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' '); return (Number(f[11]) + Number(f[12])) / 100; } catch { return NaN; } };
const memoryOf = pid => { try { return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024; } catch { return NaN; } };

const music = await startFakeMusic(4161);
const env = { JAM_FAKE_MUSIC: music.url, JAM_LIMIT_SCALE: '100000', MAX_PEOPLE_PER_ROOM: '500', SESSION_SECRET: 'load', ...(REDIS ? { REDIS_URL: String(REDIS) } : {}) };
const servers = await Promise.all((REDIS ? [4162, 4163] : [4162]).map(p => startServer(p, env)));
console.log(`${ROOMS} rooms of ${PEOPLE} people (${ROOMS * PEOPLE} in all), ${servers.length} server ${servers.length > 1 ? 'copies with Redis' : 'copy'}, ${cpus().length} CPU cores shared with the simulated people`);

const joins = [], plays = [], chats = [], answers = [];
let failed = 0;
const rooms = [];
for (let i = 0; i < ROOMS; i++) rooms.push({ people: Array.from({ length: PEOPLE }, (_, n) => person(servers[n % servers.length].base, `P${n}`)) });
await Promise.all(Array.from({ length: 10 }, async (_, w) => { // ten rooms fill up at a time
  for (let i = w; i < ROOMS; i += 10) {
    const { people } = rooms[i];
    const { state } = await people[0].create();
    await people[0].ask('room:settings', { capacity: Math.min(500, PEOPLE + 5), autoplay: false, repeat: 'one' });
    for (let k = 1; k < people.length; k += 10) await Promise.all(people.slice(k, k + 10).map(async p => { const t = Date.now(), r = await p.join(state.code); if (r.ok) joins.push(Date.now() - t); else failed++; }));
    await people[0].ask('song:add', { tracks: [0, 1, 2, 3].map(n => ({ src: 'audius', ref: `fake${n}` })), mode: 'now' });
    for (const p of people) {
      p.socket.on('state', s => { if (s.slices.play && rooms[i].sent && ['pause', 'play', 'seek'].includes(s.reason)) plays.push(Date.now() - rooms[i].sent); });
      p.socket.on('chat', m => { const t = /^t(\d+)/.exec(m.text || ''); if (t) chats.push(Date.now() - Number(t[1])); });
    }
  }
}));
line('joining a room', joins);

const cpu0 = servers.map(s => cpuOf(s.child.pid)), t0 = Date.now();
let stop = false;
await Promise.all([
  ...rooms.map(async room => { // the host does something every 5 seconds
    await wait(Math.random() * 5000);
    for (let n = 0; !stop; n++) {
      room.sent = Date.now();
      const r = await room.people[0].ask(['player:pause', 'player:play', 'player:seek'][n % 3], { position: 5 });
      if (r.ok) answers.push(Date.now() - room.sent); else failed++;
      await wait(4500 + Math.random() * 1000);
    }
  }),
  ...rooms.map(async room => { // each person says something about every 30 seconds
    while (!stop) {
      await wait(30000 / PEOPLE * (0.5 + Math.random()));
      const p = room.people[Math.floor(Math.random() * PEOPLE)];
      p.socket.emit('chat:send', { text: `t${Date.now()} hello` }, r => { if (!r?.ok) failed++; });
    }
  }),
  wait(SECONDS * 1000).then(() => { stop = true; }),
]);
const took = (Date.now() - t0) / 1000;
line('host presses a button, gets answer', answers);
line('…and everyone in the room has it', plays);
line('a message reaches everyone', chats);
servers.forEach((s, i) => console.log(`  server ${i + 1}: ${((cpuOf(s.child.pid) - cpu0[i]) / took * 100).toFixed(0)}% of one CPU core, ${memoryOf(s.child.pid).toFixed(0)} MB of memory`));
const lost = rooms.flatMap(r => r.people).filter(p => !p.socket.connected).length;
console.log(`  ${failed} failed action(s), ${lost} lost connection(s)`);
rooms.forEach(r => r.people.forEach(p => p.close()));
await Promise.all(servers.map(s => s.stop())); music.close();
process.exit(failed || lost ? 1 : 0);

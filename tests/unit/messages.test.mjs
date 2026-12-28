// What may come over a live connection: every kind of message has its shape, and nothing else gets in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { MESSAGES, read } from '../../server/messages.js';
import { cleanLines } from '../../server/text.js';
import { tally } from '../../server/rooms/model.js';
import * as room from '../../server/rooms/state.js';
import { isPicture } from '../../server/rooms/covers.js';

const says = (event, data) => read(event, [data, () => {}]);

test('every message the server listens for has a shape, and every shape is for one it listens for', () => {
  const code = readdirSync('server', { recursive: true }).filter(f => f.endsWith('.js')).map(f => readFileSync(`server/${f}`, 'utf8')).join('\n');
  const heard = new Set([...code.matchAll(/\b(?:on|wrap|relay)\('([a-z]+(?::[a-zA-Z]+)?)'/g)].map(m => m[1]).filter(e => e.includes(':') && !['room:changed', 'room:ended'].includes(e))); // (those two are news between copies of the server)
  const named = new Set(Object.keys(MESSAGES));
  assert.ok(named.size > 80);
  assert.deepEqual([...heard].filter(e => !named.has(e)), [], 'without a shape they’d be refused');
  const others = code.replaceAll(/^ {2}'?[a-z:]+'?: object\(.*$/gm, '');
  assert.deepEqual([...named].filter(e => !others.includes(`'${e}'`)), [], 'nobody listens for these');
});
test('news of a room only names parts that a room has', () => {
  const parts = Object.keys(room.SLICES), code = readdirSync('server/rooms').map(f => readFileSync(`server/rooms/${f}`, 'utf8')).join('\n');
  const named = [...code.matchAll(/\bbroadcast\(\w+, ([^;]*?)\);/g)].flatMap(m => [...m[1].matchAll(/'(\w+)'/g)].slice(1).map(x => x[1]));
  assert.ok(named.length > 40, `${named.length}`);
  assert.deepEqual(named.filter(n => !parts.includes(n)), []);
});
test('everything the page sends is known', () => {
  const code = readdirSync('src', { recursive: true }).filter(f => f.endsWith('.js') && !f.startsWith('offline')).map(f => readFileSync(`src/${f}`, 'utf8')).join('\n');
  const sent = [...new Set([...code.matchAll(/\b(?:ask|act|socket\.emit)\('([a-z]+:[a-zA-Z]+)'/g)].map(m => m[1]))];
  assert.ok(sent.length > 50, `${sent.length}`);
  assert.deepEqual(sent.filter(e => !Object.hasOwn(MESSAGES, e)), []);
});
test('only the fields that belong there get through', () => {
  const r = says('chat:send', { text: 'hi', role: 'owner', constructor: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.data.text, 'hi');
  assert.ok(!Object.hasOwn(r.data, 'role') && !Object.hasOwn(r.data, 'constructor'));
});
test('what doesn’t fit is refused, and quickly', () => {
  let deep = 'x';
  for (let i = 0; i < 5000; i++) deep = [deep];
  const t0 = performance.now();
  for (const [event, data] of [
    ['chat:send', { text: 'x'.repeat(1e6) }], ['chat:send', { text: { toString: 1 } }], ['chat:send', { text: deep }], ['chat:send', 'text'], ['room:join', { code: ['ABCDEF'] }],
    ['song:add', { tracks: Array(5e5).fill(1) }], ['no:such', {}], ['__proto__', {}], ['constructor', {}], ['toString', {}], ['rtc:signal', { to: 'x', data: { kind: 'anything' } }],
  ]) assert.equal(says(event, data).ok, false, event);
  assert.ok(performance.now() - t0 < 200);
});
test('a text of any kind is cleaned in no time', () => {
  for (const piece of ['\u007f', ' ', '\n', '\n ', '\u200d', '\u202e\n', 'a\u200d']) {
    const text = piece.repeat(4e5 / piece.length), t0 = performance.now();
    cleanLines(text, 500);
    assert.ok(performance.now() - t0 < 100, JSON.stringify(piece));
  }
});
test('names like “constructor” are counted like any other', () => {
  const table = {};
  for (const name of ['constructor', 'toString']) { tally(table, name); tally(table, name); assert.equal(Object.getOwnPropertyDescriptor(table, name)?.value, 2, name); }
  tally(table, '__proto__');
  assert.equal({}.constructor, Object, 'and nothing else changes');
});
test('a cover has to be a picture, not only to be called one', () => {
  const as = (kind, bytes) => `data:image/${kind};base64,${Buffer.from(bytes).toString('base64')}`;
  assert.ok(isPicture(as('jpeg', [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])));
  for (const no of [as('jpeg', '<svg onload=alert(1)>'), as('png', [0xff, 0xd8, 0xff, 1]), as('svg+xml', '<svg>'), 'data:text/html,<b>']) assert.ok(!isPicture(no), no);
});

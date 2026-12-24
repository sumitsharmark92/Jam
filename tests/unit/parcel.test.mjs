// How rooms travel: everything in a list goes out once, and lists are sent as names (shared/parcel.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { pack, unpack } from '../../shared/parcel.js';

const nameOf = text => crypto.createHash('sha256').update(text).digest('base64url').slice(0, 11);
const song = (id, more = {}) => ({ id, title: `Song ${id}`, votes: 0, voters: [], ...more });
const room = (queue, users = []) => ({ code: 'ABCDEF', rev: 1, reason: 'x', slices: { meta: { name: 'Terrace' }, play: { media: song(1), playing: true }, queue: { queue, auto: [], pending: [song(90)] }, people: { users } } });
const over = message => JSON.parse(JSON.stringify(message)); // the way it really travels
const all = named => new Set(Object.values(named).flat());

test('a thing goes out once, and comes out the way it went in', () => {
  const phone = new Map(), first = room([song(2), song(3)], [{ id: 'a', name: 'आशा 🎧' }]);
  const one = pack(first, nameOf);
  assert.equal(Object.keys(one.message.things).length, 4);
  assert.deepEqual(unpack(over(one.message), phone), { slices: first.slices, whole: true });

  const second = room([song(3, { votes: 1, voters: ['p'] }), song(2)], [{ id: 'a', name: 'आशा 🎧' }]); // a vote for song 3
  const two = pack(second, nameOf, all(one.named));
  assert.deepEqual(Object.values(two.message.things), [song(3, { votes: 1, voters: ['p'] })], 'only what changed');
  assert.deepEqual(unpack(over(two.message), phone), { slices: second.slices, whole: true });
  assert.deepEqual(first, room([song(2), song(3)], [{ id: 'a', name: 'आशा 🎧' }]), 'packing changes nothing in the room');
});
test('a list with something unknown is left out, the rest counts', () => {
  const message = over(pack(room([song(2), song(3)], [{ id: 'a' }]), nameOf, new Set([nameOf(JSON.stringify(song(3)))])).message);
  const { slices, whole } = unpack(message, new Map());
  assert.equal(whole, false);
  assert.deepEqual(Object.keys(slices), ['meta', 'play', 'people']);
});
test('messages from a server that doesn’t pack pass as they are', () => {
  const plain = room([song(2)], [{ id: 'a' }]);
  assert.deepEqual(unpack(over(plain), new Map()), { slices: plain.slices, whole: true });
});
test('what isn’t used any more is forgotten one day, what is in use stays', () => {
  const phone = new Map(), stays = song(1);
  for (let i = 0; i < 40; i++) unpack(over(pack(room([stays, ...Array.from({ length: 100 }, (_, n) => song(i * 100 + n + 10))]), nameOf).message), phone);
  assert.ok(phone.size <= 2000, `${phone.size} things`);
  assert.ok(phone.has(nameOf(JSON.stringify(stays))));
});
test('nobody gets hold of the phone’s own copy', () => {
  const phone = new Map(), message = over(pack(room([song(2)]), nameOf).message);
  unpack(message, phone).slices.queue.queue[0].title = 'changed';
  assert.equal(unpack({ ...message, things: {} }, phone).slices.queue.queue[0].title, 'Song 2');
});

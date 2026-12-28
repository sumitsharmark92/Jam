// Who a visitor is, for limits, on every kind of host; and the line in which everyone has a place of their own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { asking, connected, hasRoom, origin, visitor } from '../../server/visitors.js';
import { fairLine } from '../../server/sources/util.js';

const req = (peer, headers = {}) => ({ headers, socket: { remoteAddress: peer } });
const who = (peer, headers, names) => origin(req(peer, headers), names).who;

test('nobody in front: the connection’s own address, whatever the visitor claims', () => {
  assert.equal(who('198.51.100.7'), '198.51.100.7');
  assert.equal(who('198.51.100.7', { 'x-forwarded-for': '203.0.113.9' }), '198.51.100.7');
  assert.equal(who('::ffff:198.51.100.7', { 'x-forwarded-for': '203.0.113.9' }), '198.51.100.7');
  assert.equal(origin({ headers: {}, address: '198.51.100.7' }).who, '198.51.100.7', 'a live connection says it differently');
});
test('our own proxy in front: the address it added itself, at the end', () => {
  assert.equal(who('127.0.0.1', { 'x-forwarded-for': '203.0.113.9, 198.51.100.7' }), '198.51.100.7');
  assert.equal(who('10.0.0.4', { 'x-forwarded-for': '203.0.113.9, 198.51.100.7, 172.18.0.2' }), '198.51.100.7', 'two of our own');
  assert.equal(who('::1', { 'x-forwarded-for': '10.1.1.1, 198.51.100.7:51234' }), '198.51.100.7', 'claiming to be one of ours');
  assert.equal(who('172.18.0.2', { 'x-forwarded-for': '192.168.1.23' }), '192.168.1.23', 'everyone at home');
  assert.equal(who('127.0.0.1', { 'x-forwarded-for': 'nonsense' }), '127.0.0.1');
  assert.equal(who(undefined, { 'x-forwarded-for': '203.0.113.9' }), 'unknown');
});
test('known hosts: the header they write', () => {
  const render = ['cf-connecting-ip', 'x-forwarded-for'];
  assert.deepEqual(origin(req('10.2.3.4', { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '192.0.2.1, 198.51.100.7, 172.70.1.1' }), render), { who: '198.51.100.7', from: 'cf-connecting-ip' });
  assert.equal(who('10.2.3.4', { 'x-forwarded-for': '198.51.100.7, 172.70.1.1' }, render), '198.51.100.7');
  assert.equal(who('172.16.0.1', { 'fly-client-ip': '198.51.100.7', 'x-forwarded-for': '192.0.2.1, 198.51.100.7, 66.241.1.1' }, ['fly-client-ip']), '198.51.100.7');
});
test('with IPv6 the whole block somebody was given counts as one visitor', () => {
  const a = who('2409:4072:6e8a:1f::1'), b = who('2409:4072:6e8a:001f:ffff:1:2:3');
  assert.equal(a, '2409:4072:6e8a:1f');
  assert.equal(b, a);
  assert.notEqual(who('2409:4072:6e8a:20::1'), a);
  assert.equal(who('10.0.0.4', { 'x-forwarded-for': '[2409:4072:6e8a:1f::9]:443' }), a);
  assert.equal(who('::1'), '0:0:0:0');
});
test('connections are counted by address, and given back', () => {
  const close = Array.from({ length: 500 }, () => connected('a'));
  assert.deepEqual([hasRoom('a'), hasRoom('b')], [false, true]);
  close.pop()();
  assert.equal(hasRoom('a'), true);
  close.forEach(c => c());
  assert.equal(visitor(req('198.51.100.7')), '198.51.100.7');
});

test('a line where everyone has a place of their own', async () => {
  const turn = fairLine(5, { each: 20, all: 30 }), order = [];
  const ask = (name, n) => asking.run({ who: name }, () => Array.from({ length: n }, () => turn().then(() => order.push(name))));
  const many = ask('a', 20);
  await many[0];
  const late = ask('b', 2);
  await Promise.all(late);
  assert.ok(order.length <= 6, `b waited for ${order.length - 2} of a’s`);
  assert.equal(order.at(-1), 'b');
  await Promise.all(many);
});
test('and it doesn’t grow without end', async () => {
  const turn = fairLine(1, { each: 20, all: 30 });
  const ask = (name, n) => asking.run({ who: name }, () => Promise.allSettled(Array.from({ length: n }, () => turn())));
  const results = await Promise.all([ask('a', 50), ask('b', 50)]);
  const [a, b] = results.map(r => r.filter(x => x.status === 'fulfilled').length);
  assert.deepEqual([a, b], [20, 10]);
  assert.equal(results[0].find(x => x.status === 'rejected').reason.busy, true);
});

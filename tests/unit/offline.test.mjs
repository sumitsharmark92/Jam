import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as shim from '../../src/offline/shims/crypto.js';
import { Buffer as Tiny } from '../../src/offline/shims/buffer.js';
import { pack, post, reader, unpack, unwrap, wrap } from '../../src/offline/link.js';

test('the hashing done in a browser is the real thing', () => {
  for (const s of ['', 'abc', 'jam:some-client-id', 'नमस्ते 🎧', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(1000)]) {
    assert.equal(shim.createHash('sha256').update(s).digest('hex'), crypto.createHash('sha256').update(s).digest('hex'), s.slice(0, 20));
    assert.equal(shim.createHmac('sha256', 'k'.repeat(70)).update(s).digest('base64url'), crypto.createHmac('sha256', 'k'.repeat(70)).update(s).digest('base64url'));
  }
  assert.equal(shim.timingSafeEqual(Tiny.from('ab'), Tiny.from('ab')), true);
  assert.equal(shim.timingSafeEqual(Tiny.from('ab'), Tiny.from('ac')), false);
  assert.equal(Tiny.from('नमस्ते').toString('base64url'), Buffer.from('नमस्ते').toString('base64url'));
  assert.equal(Tiny.from(Buffer.from('नमस्ते').toString('base64url'), 'base64url').toString(), 'नमस्ते');
  assert.ok([...Array(50)].every(() => { const n = shim.randomInt(32); return n >= 0 && n < 32; }));
});

const PRINT = Array.from({ length: 32 }, (_, i) => (i * 7 + 3).toString(16).padStart(2, '0').toUpperCase()).join(':');
const sdp = ['v=0', 'o=- 46117317 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=extmap-allow-mixed', 'a=msid-semantic: WMS', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
  'a=candidate:1 1 udp 2113937151 192.168.43.1 51234 typ host generation 0 network-cost 999', 'a=candidate:2 1 udp 2113937151 0b5c1f6e-93a1-4b41-8a52-7a3b6f4a1c0d.local 9 typ host',
  'a=candidate:3 1 tcp 1518280447 192.168.43.1 9 typ host tcptype active', 'a=candidate:4 1 udp 2113937151 2401:4900:1c2a::17 60000 typ host',
  'a=ice-ufrag:Ab+/', 'a=ice-pwd:0123456789abcdefghijklmn', `a=fingerprint:sha-256 ${PRINT}`, 'a=setup:actpass', 'a=mid:0', 'a=sctp-port:5000', ''].join('\r\n');
test('a connection description fits in a small code and comes out whole', () => {
  const code = pack(sdp, { n: 'आशा', f: '🦊', c: 'ABCDEF' });
  assert.ok(code.length < 300 && /^JAM1[\w-]+$/.test(code), `${code.length} characters`);
  const o = unpack(code, 'offer');
  assert.deepEqual(o.note, { n: 'आशा', f: '🦊', c: 'ABCDEF' });
  for (const part of ['192.168.43.1 51234', '0b5c1f6e-93a1-4b41-8a52-7a3b6f4a1c0d.local 9', '2401:4900:1c2a::17 60000', 'a=ice-ufrag:Ab+/\r\n', 'a=ice-pwd:0123456789abcdefghijklmn\r\n', PRINT, 'a=setup:actpass']) assert.ok(o.sdp.includes(part), part);
  assert.ok(!o.sdp.includes('tcp'));
  assert.ok(unpack(code, 'answer').sdp.includes('a=setup:active'));
  for (const no of ['', 'https://sumit-labs.me/r/ABCDEF', 'JAM1', 'JAM1????', `${code.slice(0, 40)}`]) assert.equal(unpack(no, 'offer'), null, no);
});
test('messages carry pieces of files unharmed', () => {
  const plain = { e: 'chat:send', a: [{ text: 'हाय' }], n: 3 };
  assert.deepEqual(unwrap(wrap(plain)), plain);
  const data = new Uint8Array(5000).map((_, i) => i % 251).buffer, back = unwrap(wrap({ e: 'file:chunk', a: [{ to: 'x', seq: 4, data }] }));
  assert.equal(back.a[0].seq, 4);
  assert.deepEqual(new Uint8Array(back.a[0].data), new Uint8Array(data));
});
test('long messages travel in pieces, because a channel takes 256 KB at most', () => {
  const sent = [], ch = { readyState: 'open', send(x) { assert.ok((x.byteLength ?? Buffer.byteLength(x)) <= 262144, 'fits'); sent.push(x); } }, read = reader();
  const long = { e: 'state', a: [{ text: '🎧'.repeat(150000), n: 1 }] }, short = { e: 'chat', a: [{ text: '+1' }] };
  post(ch, long); post(ch, short);
  assert.ok(sent.length > 4, `${sent.length} pieces`);
  assert.deepEqual(sent.map(x => read(x)).filter(Boolean), [long, short], 'both arrive whole, once, in order');
  assert.throws(() => reader()('=not a message'), 'nonsense is still nonsense');
  const flood = reader();
  for (let i = 0; i < 300; i++) flood(`+${'x'.repeat(60000)}`); // somebody who never finishes
  assert.throws(() => flood('={}'));
  assert.deepEqual(flood(wrap(short)), short, 'and the next message is fine');
});

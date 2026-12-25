// Notifications: is what we send exactly what browsers can read? The example is the one in the standard itself (RFC 8291, section 5).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const pair = crypto.createECDH('prime256v1'); pair.generateKeys();
process.env.PUSH_PUBLIC_KEY = pair.getPublicKey('base64url'); process.env.PUSH_PRIVATE_KEY = pair.getPrivateKey('base64url');
const { encrypt, readSubscription } = await import('../../server/push.js');
const raw = s => Buffer.from(s, 'base64url');
const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };

test('the example from the standard comes out letter by letter', () => {
  const got = encrypt('When I grow up, I want to be a watermelon', keys, { salt: raw('DGv6ra1nlYgDCS1FRnbzlw'), pair: raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') });
  assert.equal(got.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
test('only addresses at the browsers’ own services are taken', () => {
  for (const good of ['https://fcm.googleapis.com/fcm/send/abc:def', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://web.push.apple.com/abc']) assert.equal(readSubscription({ endpoint: good, keys }).endpoint, good);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com:8443/x', 'https://127.0.0.1/', 'nonsense', null]) assert.equal(readSubscription({ endpoint: bad, keys }), null, String(bad));
  assert.equal(readSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys: { ...keys, auth: 'short' } }), null);
  assert.equal(readSubscription(null), null);
});

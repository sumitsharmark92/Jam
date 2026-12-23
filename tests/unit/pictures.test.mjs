// Covers whose server is away: the picture comes from one of the spare servers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bestPicture, loadPicture } from '../../src/utils/pictures.js';

/** An image that loads only from these servers. */
class Img extends EventTarget {
  constructor(...up) { super(); this.up = up; this.asked = []; this.complete = false; this.isConnected = false; }
  set src(url) { this.asked.push(url); queueMicrotask(() => { this.complete = true; this.dispatchEvent(new Event(this.up.some(h => url.includes(h)) ? 'load' : 'error')); }); }
}
const settle = () => new Promise(r => setTimeout(r, 5));
const art = 'https://a.example/content/xyz/480x480.jpg#b.example,c.example';

test('a cover that fails is fetched from the next server, and that server is remembered', async () => {
  const img = new Img('c.example');
  let gone = 0;
  loadPicture(img, art, () => gone++);
  await settle();
  assert.deepEqual(img.asked, ['https://a.example/content/xyz/480x480.jpg', 'https://b.example/content/xyz/480x480.jpg', 'https://c.example/content/xyz/480x480.jpg']);
  assert.equal(gone, 0);
  // a and b let us down a moment ago, so the next cover starts with c.
  assert.equal(bestPicture('https://b.example/content/other/480x480.jpg#a.example,c.example'), 'https://c.example/content/other/480x480.jpg');
});
test('when no server has it, the coloured tile stays', async () => {
  const img = new Img();
  let gone = 0;
  loadPicture(img, 'https://d.example/1.jpg#e.example', () => gone++);
  await settle();
  assert.equal(img.asked.length, 2);
  assert.equal(gone, 1);
});
test('pictures without spare servers work as always', async () => {
  const img = new Img('radio.example');
  loadPicture(img, 'https://radio.example/logo.png#top');
  await settle();
  assert.equal(bestPicture(''), '');
  assert.equal(bestPicture('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
});

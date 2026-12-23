// How we ask Audius: not too fast, again when it says "too many", and with every cover's spare servers noted.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const asked = [];
let refuse = 0, server, audius, browse;
const song = (i, more = {}) => ({
  id: `song${i}`, title: `Song ${i}`, duration: 180, mood: 'Peaceful', genre: 'Lo-Fi', user: { id: `u${i}`, name: `Artist ${i}` },
  artwork: { '480x480': `https://one.example/content/${i}/480x480.jpg`, '1000x1000': `https://one.example/content/${i}/1000x1000.jpg`, mirrors: ['https://two.example', 'https://one.example', 'http://not-safe.example', 'https://three.example/'] }, ...more,
});
before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    asked.push({ at: Date.now(), path: url.pathname, q: url.searchParams });
    if (refuse > 0) { refuse--; res.statusCode = 429; return res.end('{}'); }
    if (url.searchParams.get('time') === 'year') { res.statusCode = 400; return res.end('{}'); }
    const data = url.pathname.endsWith('/search') ? Array.from({ length: 30 }, (_, i) => song(100 + i, { mood: i % 2 ? 'Easygoing' : 'Peaceful' })) : [song(1), song(2, { mood: 'Fiery' }), song(3, { duration: 3000 })];
    res.end(JSON.stringify({ data }));
  });
  await new Promise(r => server.listen(0, r));
  process.env.AUDIUS_API = `http://localhost:${server.address().port}`;
  audius = await import('../../server/sources/audius.js');
  ({ browse } = await import('../../server/sources/index.js'));
});
after(() => server.close());

test('“too many” isn’t the end: the question is asked again', async () => {
  refuse = 1;
  assert.equal((await audius.trending({ genre: 'Lo-Fi' })).length, 3);
  assert.equal(asked.length, 2);
});
test('a question that makes no sense isn’t repeated', async () => {
  asked.length = 0;
  await assert.rejects(audius.trending({ time: 'year' }), /400/);
  assert.equal(asked.length, 1);
});
test('many questions at once go out one after the other', async () => {
  asked.length = 0;
  await Promise.all(['a', 'b', 'c', 'd', 'e'].map(q => audius.search(q)));
  assert.equal(asked.length, 5);
  assert.ok(asked.at(-1).at - asked[0].at > 380, `${asked.at(-1).at - asked[0].at} ms for five`);
});
test('covers carry their spare servers along, but only safe ones', async () => {
  const [t] = await audius.trending({});
  assert.equal(t.art, 'https://one.example/content/1/480x480.jpg#two.example,three.example');
  assert.equal(t.artBig, 'https://one.example/content/1/1000x1000.jpg#two.example,three.example');
});
test('a mood shelf is full of that mood, and holds no DJ mixes', async () => {
  asked.length = 0;
  const list = await browse('mood:chill');
  assert.deepEqual(asked.find(a => a.path.endsWith('/search')).q.getAll('mood'), ['Peaceful', 'Easygoing', 'Cool', 'Tender']);
  assert.ok(list.length === 31 && list[0].ref === 'song1' && list.every(t => ['Peaceful', 'Easygoing'].includes(t.mood) && t.duration < 500));
  assert.equal(new Set(list.map(t => t.ref)).size, list.length);
});

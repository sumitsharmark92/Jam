// YouTube gives a whole site about 100 searches a day. One person, or autoplay, mustn't use them all up.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

const asked = [], real = globalThis.fetch;
let refuse = 0, youtube, sources, asking;
before(async () => {
  globalThis.fetch = async url => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (!hostname.endsWith('googleapis.com')) return Response.json({ data: [] });
    asked.push(pathname.split('/').pop());
    if (refuse && pathname.endsWith('/search')) return Response.json({}, { status: refuse });
    if (pathname.endsWith('/search')) return Response.json({ items: [{ id: { videoId: `v${String(asked.length).padStart(10, '0')}` } }] });
    if (pathname.endsWith('/videos')) return Response.json({ items: searchParams.get('id').split(',').map(id => ({ id, snippet: { title: `Video ${id}`, channelTitle: 'A channel' }, contentDetails: { duration: 'PT3M' } })) });
    return Response.json({});
  };
  process.env.YOUTUBE_API_KEY = 'a-key'; process.env.YOUTUBE_SEARCHES_PER_DAY = '20'; process.env.LOG_LEVEL = 'silent';
  youtube = await import('../../server/sources/youtube.js');
  sources = await import('../../server/sources/index.js');
  ({ asking } = await import('../../server/visitors.js'));
});
after(() => { globalThis.fetch = real; });
const searches = () => asked.filter(a => a === 'search').length;
const as = (who, fn) => asking.run({ who }, fn);

test('the day’s searches are shared out', async () => {
  const tries = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => as('greedy', () => youtube.search(`greedy ${i}`))));
  assert.equal(tries.filter(t => t.status === 'fulfilled').length, 5, 'a quarter for one person');
  assert.equal(searches(), 5);
  await as('greedy', () => youtube.search('greedy 0'));
  assert.equal(searches(), 5, 'the same question again costs nothing');
  assert.equal((await as('friend', () => youtube.search('a song'))).length, 1, 'others still find videos');
  for (let i = 0; i < 4; i++) await as('friend', () => youtube.search(`more ${i}`));
  assert.equal(searches(), 10);
  await assert.rejects(as('room', () => youtube.similar({ title: 'Some song', author: 'Somebody' })), 'autoplay leaves the second half alone');
  for (let i = 0; i < 4; i++) assert.equal((await as('third', () => sources.search(`all ${i}`))).videos.length, 1);
  assert.equal(searches(), 14);
  const r = await as('fourth', () => sources.search('one more'));
  assert.deepEqual([r.videos, r.down.includes('videos')], [[], true], 'the last ones are for people who only want a video');
  assert.equal((await as('fourth', () => sources.search('one more', 'videos'))).videos.length, 1);
});
test('when YouTube says it was enough, nobody keeps asking', async () => {
  refuse = 403;
  await assert.rejects(as('fifth', () => youtube.search('refused')), /403/);
  const n = searches();
  await assert.rejects(as('fifth', () => youtube.search('refused again')));
  assert.equal(searches(), n);
  const t = await youtube.track('abcdefghijk');
  assert.equal(t.title, 'Video abcdefghijk', 'pasted links still get their names');
});

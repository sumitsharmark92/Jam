import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerParts, clean, isCorrectGuess, maskTitle } from '../../server/text.js';
import { readLink } from '../../server/sources/index.js';
import { isoToSeconds, playlistId } from '../../server/sources/youtube.js';
import { bucket, windowLimit } from '../../server/limits.js';
import { cleanLibrary, securityHeaders } from '../../server/http.js';

test('guesses: spelling slips are fine, wrong songs are not', () => {
  const parts = answerParts('Tum Hi Ho (Official Video) | Aashiqui 2', 'Arijit Singh');
  for (const ok of ['tum hi ho', 'Tum hi hoo', 'aashiqui 2', 'arijit singh', 'TUM HI HO!']) assert.ok(isCorrectGuess(ok, parts), ok);
  for (const bad of ['kesariya', 'hi', 'tum', 'x']) assert.ok(!isCorrectGuess(bad, parts), bad);
});
test('clues show only first letters', () => assert.equal(maskTitle('Tum Hi Ho (Official Video)'), 'T__  H_  H_'));
test('names can’t smuggle control or direction characters', () => assert.equal(clean('  Ra\u202Ehul\n\u0007 S ', 24), 'Ra hul S'));
test('links are read without fetching them', () => {
  assert.deepEqual(readLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ').lookup, ['youtube', 'dQw4w9WgXcQ']);
  assert.deepEqual(readLink('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDxxxxxxxxxxxx').lookup, ['youtube', 'dQw4w9WgXcQ']);
  assert.equal(readLink('https://www.youtube.com/playlist?list=PL1234567890ab').list, 'PL1234567890ab');
  assert.equal(readLink('https://example.com/a/my_song-final.mp3').track.title, 'My song final');
  assert.equal(readLink('https://example.com/clip.mp4').track.type, 'video');
  assert.equal(readLink('http://example.com/a.mp3').track.url, 'https://example.com/a.mp3');
  assert.ok(readLink('javascript:alert(1)').error);
  assert.ok(readLink('kesariya').error);
  assert.ok(readLink('https://open.spotify.com/track/abc').find);
});
test('YouTube helpers', () => {
  assert.equal(isoToSeconds('PT1H2M3S'), 3723);
  assert.equal(playlistId('https://evil.com/playlist?list=PL1234567890ab'), null);
});
test('rate limits', () => {
  const b = bucket(2, 1);
  assert.equal(b(), 0); assert.equal(b(), 0); assert.ok(b() > 0);
  const w = windowLimit(2, 1000);
  assert.ok(w('a') && w('a') && !w('a') && w('b'));
});
test('a synced library keeps only known fields', () => {
  const lib = cleanLibrary({ liked: [{ src: 'audius', ref: 'abc', title: 'x', art: 'javascript:1', evil: 1 }, { src: 'nope', ref: 'x' }], playlists: [{ id: 'p1', name: '', items: [{ src: 'radio', ref: 'r' }] }] });
  assert.equal(lib.liked.length, 1);
  assert.equal(lib.liked[0].art, '');
  assert.equal(lib.liked[0].evil, undefined);
  assert.equal(lib.playlists[0].name, 'Playlist');
});
test('Vercel sends the same security headers as the server', () => {
  const v = JSON.parse(readFileSync('vercel.json', 'utf8')).headers.find(h => h.source === '/(.*)').headers;
  assert.deepEqual(Object.fromEntries(v.map(h => [h.key, h.value])), securityHeaders);
});

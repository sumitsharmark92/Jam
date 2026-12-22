import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerParts, clean, isCorrectGuess, maskTitle } from '../../server/text.js';
import { readLink } from '../../server/sources/index.js';
import { isoToSeconds, playlistId } from '../../server/sources/youtube.js';
import { looksCopied, withoutArtist } from '../../server/sources/audius.js';
import { bucket, windowLimit } from '../../server/limits.js';
import { cleanLibrary, securityHeaders } from '../../server/http.js';

test('guesses: spelling slips are fine, wrong songs are not', () => {
  const parts = answerParts('Tum Hi Ho (Official Video) | Aashiqui 2', 'Arijit Singh');
  for (const ok of ['tum hi ho', 'Tum hi hoo', 'aashiqui 2', 'arijit singh', 'TUM HI HO!']) assert.ok(isCorrectGuess(ok, parts), ok);
  for (const bad of ['kesariya', 'hi', 'tum', 'x']) assert.ok(!isCorrectGuess(bad, parts), bad);
});
test('copied uploads are left out, artists’ own songs stay', () => {
  for (const [title, by] of [
    ['Yasir Hussain Parmish Verma Latest Punjabi Songs New Punjabi Songs (mp3cut.net)', 'YKK'], ['Bollywood_Mashup___Hindi_Mashup__Best_Of_2022_Mashup', 'NFThunk'],
    ['295 - Sidhu Moose Wala', 'Punjabi Songs'], ['Tum Hi Ho 320Kbps', 'x'], ['Kesariya (Full Video)', 'x'], ['Song - PagalWorld.com', 'x'], ['Zee Music Company presents', 'x'], ['Anything', 'Best Hindi Songs'], ['Kaavaalaa from jailer tamil', 'x'], ['Theme from the movie Rockstar', 'x'], ['Apna Bana Le - Bhediya _ Varun Dhawan, Kriti Sanon_ Sachin-Jigar', 'x'],
  ]) assert.ok(looksCopied(title, by), title);
  for (const [title, by] of [
    ['Bombay Tu Hi Re x ATTLAS (Bollywood Mashup)', 'PARTYPREET'], ['punjabi_lover', 'thegabrutracks'], ['Shayad | Arijit Singh song Cover | Daksh Kalra', 'Daksh Kalra'], ['Mr. Brightside (edit)', 'DJ In'],
    ['Punjabi MC - Beware Of The Boys [BERGE Remix]', 'BERGE'], ['Love For The Game (Short Mix)', 'Crypto Ravers'], ['Best Of Me', 'Hindi Zahra'], ['Postcards from Delhi', 'x'], ['Vol. 2', 'Indian Ocean'],
  ]) assert.ok(!looksCopied(title, by), title);
});
test('a title doesn’t repeat the artist', () => {
  assert.equal(withoutArtist('Fer Bronckers - Doomsday', 'Fer Bronckers'), 'Doomsday');
  assert.equal(withoutArtist('HINDIA - betty (feat. White Chorus)', 'Hindia'), 'betty (feat. White Chorus)');
  for (const [title, artist] of [['Dabow Flip', 'Dabow'], ['Justice', 'Justice'], ['Justice - ', 'Justice'], ['A-ha moments', 'A'], ['Take On Me', '']]) assert.equal(withoutArtist(title, artist), title);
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

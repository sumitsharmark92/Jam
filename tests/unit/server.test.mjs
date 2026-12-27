import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { answerParts, clean, cleanLines, isCorrectGuess, maskTitle } from '../../server/text.js';
import { readLink } from '../../server/sources/index.js';
import { isoToSeconds, playlistId } from '../../server/sources/youtube.js';
import { looksCopied, withoutArtist } from '../../server/sources/audius.js';
import { bucket, windowLimit } from '../../server/limits.js';
import { cleanLibrary, securityHeaders } from '../../server/http.js';
import { blend, cleanLikes } from '../../server/rooms/taste.js';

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
test('invisible joiners stay where they hold an emoji or a letter together, and nowhere else', () => {
  for (const fine of ['Riya ❤️\u200d🔥', '👨\u200d👩\u200d👧', '👩🏽\u200d💻 Asha', 'दर्\u200dया', 'র\u200d্যাপ', 'ශ්\u200dරී', 'അവന്\u200d വന്നു', 'അവന്\u200d', 'می\u200cخواهم']) assert.equal(clean(fine, 60), fine);
  for (const [tricky, seen] of [['As\u200dha', 'As ha'], ['Са\u200dша', 'Са ша'], ['Rene\u0301\u200d', 'Rene\u0301'], ['\u200d\u200c', ''], ['Asha\u200d', 'Asha'], ['\u200dया', 'या'], ['या\u200d\u200d\u200dया', 'या या'], ['या\u200bया', 'या या'], ['🔥 \u200d 🔥', '🔥 🔥'], ['\u2003\u200d\u2003', ''], ['\u3164', ''], ['\u2800', ''], ['As\u00adha\u2060', 'As ha']]) assert.equal(clean(tricky, 60), seen);
  assert.equal(clean('👨\u200d👩\u200d👧', 3), '👨', 'cut in the middle: no loose joiner at the end');
});
test('a text cut to its length never ends in half an emoji, and nothing odd gets through', () => {
  assert.equal(clean(`${'x'.repeat(39)}🎉`, 40), 'x'.repeat(39));
  assert.equal(clean(`${'x'.repeat(38)}🎉`, 40), `${'x'.repeat(38)}🎉`);
  assert.equal(cleanLines('a\u0000b\ud83dc\udc4d', 500), 'a bc');
  assert.equal(cleanLines('  one \r\n\n\n\n two\t \u0007 three \u202e ', 500), 'one\n\ntwo three');
  assert.equal(cleanLines('👨‍👩‍👧 र‍्य', 500), '👨‍👩‍👧 र‍्य', 'joined emoji and letters stay joined');
  assert.equal(cleanLines(' half: \ud83d', 500), 'half:');
  assert.equal(cleanLines(undefined, 500), '');
});
test('a key that opens the whole database never gets as far as a page', () => {
  const part = o => Buffer.from(JSON.stringify(o)).toString('base64url'), older = role => `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role })}.c2ln`;
  // The website is built with this setting, and the live server hands it to browsers. Both read it from config.js.
  const start = SUPABASE_PUBLISHABLE_KEY => spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./server/config.js')"], { env: { ...process.env, SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_PUBLISHABLE_KEY }, encoding: 'utf8' });
  for (const key of ['sb_publishable_abc123', older('anon'), '']) assert.equal(start(key).status, 0, key || 'none');
  for (const key of ['sb_secret_abc123', older('service_role'), ` ${older('service_role')}`]) {
    const { status, stderr } = start(key);
    assert.notEqual(status, 0, key);
    assert.match(stderr, /holds a secret key/);
    assert.ok(!stderr.includes(key.trim().slice(-20)), 'and the log doesn’t show it either');
  }
  assert.match(readFileSync(new URL('../../build.mjs', import.meta.url), 'utf8'), /from '\.\/server\/config\.js'/);
});
test('a timer that fails in one room doesn’t end the server for everyone', async () => {
  const mistake = "const { newRoom, rooms } = await import('./server/rooms/model.js'); const { ensureClock } = await import('./server/rooms/game.js');"
    + "const room = newRoom('BROKEN', { clientId: 'a', name: 'Asha' }); rooms.set('BROKEN', room);"
    + "room.game = { scores: 'broken', round: 1, status: 'round', hintAt: Date.now() + 5, endsAt: Date.now() + 60000 }; ensureClock(room);"
    + "setTimeout(() => { console.log('still here'); process.exit(0); }, 60);";
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', mistake], { env: { ...process.env, LOG_LEVEL: 'error', REDIS_URL: '' }, encoding: 'utf8' });
  assert.equal(stdout.trim(), 'still here', stderr);
  assert.equal(status, 0);
  assert.match(stderr, /"level":"error","event":"hint"/, 'and the log says where it went wrong');
});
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
  for (const page of ['https://vimeo.com/76979871', 'https://www.facebook.com/watch?v=1', 'https://x.com/a/status/1/video/1']) assert.equal(readLink(page).page, 'share', page);
  assert.equal(readLink('https://www.netflix.com/watch/1').page, 'locked');
  assert.equal(readLink('https://player.vimeo.com/files/clip.mp4').track.type, 'video', 'a file is a file, wherever it lies');
  assert.equal(readLink('https://notvimeo.com/clip.mp3').track.type, 'audio');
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
test('playlists from elsewhere are kept with their songs known by name', () => {
  const [p] = cleanLibrary({ playlists: [{ id: 'a', name: 'Road trip', from: 'Spotify', items: [['Tum Hi Ho', 'Arijit Singh', 262.4], ['', 'nobody'], ['\u0007Pasoori', null], [{}], { src: 'audius', ref: 'x', title: 'Found', was: 'find:tum hi ho~arijit singh' }] }] }).playlists;
  assert.deepEqual([p.from, p.items.length], ['Spotify', 3]);
  assert.deepEqual(p.items.slice(0, 2), [['Tum Hi Ho', 'Arijit Singh', 262], ['Pasoori', '']]);
  assert.equal(p.items[2].was, 'find:tum hi ho~arijit singh');
});
test('Vercel sends the same security headers as the server', () => {
  const v = JSON.parse(readFileSync('vercel.json', 'utf8')).headers.find(h => h.source === '/(.*)').headers;
  assert.deepEqual(Object.fromEntries(v.map(h => [h.key, h.value])), securityHeaders);
});

const like = (ref, title, author) => ({ src: 'audius', ref, title, author });
test('group picks: shared songs first, then shared artists, and nobody is left out', () => {
  const people = [
    { pid: 'a', name: 'Asha', songs: [like('s1', 'Slow Rain', 'Mira'), like('s2', 'Tabla Jam', 'Ravi'), like('s3', 'Kites', 'Anaya'), like('s4', 'Ferry', 'Harbour')] },
    { pid: 'b', name: 'Bilal', songs: [like('s9', 'slow rain!', 'MIRA'), like('s5', 'Dhol Night', 'Ravi'), like('s6', 'Metal', 'Loud')] }, // the same song, uploaded twice
    { pid: 'c', name: 'Chris', songs: [like('s7', 'Jazz One', 'Coltrane')] },
  ];
  const picks = blend(people, { max: 6 });
  assert.deepEqual(picks[0].fans, ['Asha', 'Bilal']);
  assert.equal(picks[0].title, 'Slow Rain');
  assert.deepEqual(new Set(picks.slice(1, 3).map(p => p.author)), new Set(['Ravi']));
  assert.deepEqual(picks.find(p => p.ref === 's2').near, ['Bilal']);
  assert.ok(picks.some(p => p.ref === 's7'), 'Chris shares nothing with the others, and still gets a song in');
  assert.ok(!blend(people, { not: new Set(['audius:s1']), max: 6 }).some(p => p.title === 'Slow Rain'), 'not what has just been played');
  assert.equal(blend([{ pid: 'a', name: 'Asha', songs: Array.from({ length: 9 }, (_, i) => like(`x${i}`, `Song ${i}`, 'One Artist')) }], { max: 6 }).length, 2, 'at most two by the same artist');
  assert.deepEqual(blend([]), []);
});
test('likes from a browser are cleaned before use', () => {
  const list = cleanLikes([like('ok123', 'Fine', 'x'), like('ok123', 'Twice', 'x'), { src: 'file', ref: 'abcd', title: 'Mine' }, { src: 'link', ref: 'http://x', title: 'x' }, { src: 'audius', ref: '../../etc', title: 'x' }, { src: 'audius', ref: 'noTitle' }, null, 7]);
  assert.deepEqual(list.map(s => s.title), ['Fine']);
  assert.deepEqual(cleanLikes('nope'), []);
  assert.equal(cleanLikes(Array.from({ length: 150 }, (_, i) => like(`song${i}`, `S${i}`, 'x'))).length, 60);
});

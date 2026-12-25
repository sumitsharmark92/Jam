// Playlists people bring from elsewhere: every song, in its order, whatever the file looks like. And finding the right song.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { holdsLists, readLine, readList, readText, table, toFind } from '../../src/features/bring/read.js';
import { unzip } from '../../src/features/bring/zip.js';
import { coreTitle, mainArtist, score } from '../../server/sources/match.js';

// The shape of Spotify's own file, as its "Download your data" sends it.
const track = (trackName, artistName) => ({ track: { trackName, artistName, albumName: 'An album', trackUri: 'spotify:track:0' }, episode: null, audiobook: null, localTrack: null, addedDate: '2025-02-01' });
const spotify = { playlists: [
  { name: 'Road trip 🚗', lastModifiedDate: '2025-02-01', collaborators: [], items: [track('Tum Hi Ho', 'Arijit Singh'), track('Kesariya (From "Brahmastra")', 'Pritam'), { track: null, episode: { episodeName: 'A podcast' }, localTrack: null }, { track: null, localTrack: { uri: 'spotify:local:Kavi+Rao:Demo:Night+Bus+Home:228' } }], description: null, numberOfFollowers: 0 },
  { name: 'हिन्दी गाने', items: [track('तुम ही हो', 'अरिजीत सिंह')] }, { name: 'Empty', items: [] },
] };

test('Spotify’s file: the same playlists, names and order', () => {
  const lists = readList(JSON.stringify(spotify), 'Playlist1.json');
  assert.deepEqual(lists.map(l => [l.name, l.songs.length]), [['Road trip 🚗', 3], ['हिन्दी गाने', 1]]);
  assert.deepEqual(lists[0].songs, [{ title: 'Tum Hi Ho', artist: 'Arijit Singh' }, { title: 'Kesariya (From "Brahmastra")', artist: 'Pritam' }, { title: 'Night Bus Home', artist: 'Kavi Rao', duration: 228 }]);
  const liked = readList(JSON.stringify({ tracks: [{ artist: 'Prateek Kuhad', album: 'x', track: 'cold/mess', uri: 'spotify:track:1' }], albums: [], shows: [] }), 'YourLibrary.json');
  assert.deepEqual([liked[0].name, liked[0].liked, liked[0].songs[0].title], ['Liked on Spotify', true, 'cold/mess']);
  assert.ok(holdsLists('Spotify Account Data/Playlist2.json') && holdsLists('YourLibrary.json') && !holdsLists('Streaming_History_Audio_2024.json') && !holdsLists('Userdata.json'));
});
test('tables from export tools', () => {
  const a = readList('Track URI,Track Name,Artist Name(s),Album Name,Duration (ms)\nspotify:track:1,"Pasoori, live","Ali Sethi,Shae Gill",x,224000\n,"He said ""go""",Someone,,1000', 'my_drive.csv');
  assert.deepEqual(a, [{ name: 'my drive', songs: [{ title: 'Pasoori, live', artist: 'Ali Sethi, Shae Gill', duration: 224 }, { title: 'He said "go"', artist: 'Someone', duration: 1 }] }]);
  const b = readList('Track name;Artist name;Playlist name\nOne;A;First\nTwo;B;Second\nThree;C;First');
  assert.deepEqual(b.map(l => [l.name, l.songs.map(s => s.title).join()]), [['First', 'One,Three'], ['Second', 'Two']]);
  assert.deepEqual(table('a\tb\r\n1\t2\r\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(readList('#EXTM3U\n#PLAYLIST:Gym\n#EXTINF:200,Diljit Dosanjh - Lover\nx.mp3', 'x.m3u'), [{ name: 'Gym', songs: [{ title: 'Lover', artist: 'Diljit Dosanjh', duration: 200 }] }]);
});
test('plain text, however it was copied', () => {
  assert.deepEqual(readLine('3. Tum Hi Ho – Arijit Singh  4:22'), { title: 'Tum Hi Ho', artist: 'Arijit Singh' });
  assert.deepEqual(readLine('Levitating by Dua Lipa'), { title: 'Levitating', artist: 'Dua Lipa' });
  assert.deepEqual(readLine('Pasoori'), { title: 'Pasoori', artist: '' });
  assert.equal(readLine('https://open.spotify.com/track/1'), null);
  const mostlyArtistFirst = readText('Arijit Singh - Tum Hi Ho\nArijit Singh - Channa Mereya\nArijit Singh - Kesariya')[0].songs;
  assert.deepEqual(mostlyArtistFirst.map(s => s.title), ['Tum Hi Ho', 'Channa Mereya', 'Kesariya']);
  assert.equal(readList('not a list at all {', 'x.json').length, 1, 'a line is a line');
  assert.deepEqual(readList('{ broken', 'x.json'), []);
});
test('the zip Spotify sends', async () => {
  const files = [['Spotify Account Data/Userdata.json', '{"secret":1}', 8], ['Spotify Account Data/Playlist1.json', JSON.stringify(spotify), 8], ['Spotify Account Data/YourLibrary.json', '{"tracks":[]}', 0]], parts = [], list = [];
  let at = 0;
  const num = (n, b) => { const x = Buffer.alloc(b); if (b === 2) x.writeUInt16LE(n); else x.writeUInt32LE(n); return x; };
  for (const [name, text, how] of files) {
    const raw = Buffer.from(text), data = how ? deflateRawSync(raw) : raw, n = Buffer.from(name), common = [num(20, 2), num(0, 2), num(how, 2), num(0, 4), num(0, 4), num(data.length, 4), num(raw.length, 4), num(n.length, 2)];
    const head = Buffer.concat([num(0x04034b50, 4), ...common, num(3, 2), n, Buffer.from('xyz'), data]);
    list.push(Buffer.concat([num(0x02014b50, 4), num(20, 2), ...common, num(0, 2), num(0, 2), num(0, 2), num(0, 2), num(0, 4), num(at, 4), n]));
    parts.push(head); at += head.length;
  }
  const dir = Buffer.concat(list), end = Buffer.concat([num(0x06054b50, 4), num(0, 4), num(files.length, 2), num(files.length, 2), num(dir.length, 4), num(at, 4), num(0, 2)]);
  globalThis.window = globalThis;
  const got = await unzip(new Blob([...parts, dir, end]), holdsLists);
  assert.deepEqual(got.map(f => f.name), ['Spotify Account Data/Playlist1.json', 'Spotify Account Data/YourLibrary.json'], 'nothing else is even opened');
  assert.equal(readList(got[0].text, got[0].name).length, 2);
  await assert.rejects(unzip(new Blob(['no zip']), holdsLists), /can’t be opened/);
});
test('the same song is one song, wherever it stands', () => {
  assert.equal(toFind({ title: 'Tum Hi Ho', artist: 'Arijit Singh' }).ref, toFind({ title: 'TUM HI HO', artist: 'arijit singh' }).ref);
});
test('the right song, or none', () => {
  const want = { title: 'Tum Hi Ho (From "Aashiqui 2")', artist: 'Mithoon, Arijit Singh' }, s = (title, author, duration = 260) => score({ title, author, duration }, want);
  assert.equal(coreTitle('Kesariya - From "Brahmastra"'), 'Kesariya');
  assert.equal(coreTitle('Lover feat. Someone'), 'Lover');
  assert.equal(mainArtist('Arijit Singh, Mithoon'), 'Arijit Singh');
  const real = s('Tum Hi Ho - Aashiqui 2 | Arijit Singh | Mithoon (Official Video)', 'T-Series');
  assert.ok(real > 6);
  assert.ok(s('Tum Hi Ho', 'Arijit Singh - Topic') > real, 'the artist’s own channel first');
  assert.ok(s('Tum Hi Ho (Slowed + Reverb)', 'Lofi Boy') < 3.4, 'not somebody’s slowed version');
  assert.ok(s('Tum Hi Ho karaoke', 'Sing King') < 3.4);
  assert.equal(s('Tum Se Hi', 'Mohit Chauhan'), 0, 'another song');
  assert.ok(s('Tum Hi Ho', 'Some Guy') < 6.2, 'on Audius the artist has to be right too');
  assert.ok(score({ title: 'तुम ही हो', author: 'अरिजीत सिंह', duration: 200 }, { title: 'तुम ही हो', artist: 'अरिजीत सिंह' }) > 6);
});

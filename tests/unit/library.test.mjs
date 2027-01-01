// Your library on your own phone: lists from elsewhere with songs known only by name, what was found for them, what you chose
// yourself, and the song that a room of yours begins with. No page here, only the phone's storage and the little the code asks for.
import test from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map(), storage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } };
Object.assign(globalThis, {
  window: globalThis, addEventListener() {}, localStorage: storage, sessionStorage: storage, location: { search: '' }, fetch: async () => ({ json: async () => ({}) }),
  document: { hidden: false, body: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
});
const { toFind } = await import('../../src/features/bring/read.js'), { forServer, keyOf, unknown } = await import('../../src/utils/media.js');
const { fromYouTube } = await import('../../src/utils/links.js');
let n = 0;
/** The app, opened on a phone that keeps this library. */
const opened = async (library = {}) => { kept.set('jam:library', JSON.stringify(library)); return import(`../../src/features/library/store.js?phone=${++n}`); };
const today = Math.floor(Date.now() / 864e5), written = () => JSON.parse(kept.get('jam:library'));
const audius = (ref, title, author) => ({ src: 'audius', ref, title, author, duration: 200, art: '' });
const video = (ref, title, more = {}) => ({ src: 'youtube', ref, title, author: 'T-Series', duration: 268, art: '', ...more });

test('a name without a match is asked again after a week, and one that somebody looked through never', async () => {
  const name = (title, none) => [title, 'Somebody', 0, '', none], { library, noMatch } = await opened({ liked: [name('New', today), name('Nearly', today - 6), name('Old', today - 7), ['Never asked', 'Somebody'], name('Not one of them', 99999)] });
  assert.deepEqual(library().liked.map(t => [t.title, unknown(t), noMatch(t)]), [['New', true, true], ['Nearly', true, true], ['Old', true, false], ['Never asked', true, false], ['Not one of them', true, true]]);
  assert.equal(noMatch(audius('a1', 'Slow Rain', 'Mira Vale')), false, 'a song that plays is no question');
});

test('a list keeps its own names, and says what plays when that is called something else', async () => {
  const { asListed } = await opened(), name = toFind({ title: 'Tum Hi Ho', artist: 'Arijit Singh', sp: '4cOdK2wGLETKBW3PvgPWqT' });
  const same = asListed(name, audius('a1', 'Tum hi ho!', 'ARIJIT SINGH')), other = asListed(name, audius('a2', 'Tum Hi Ho (Cover)', 'Lofi Boy')), nobody = asListed(toFind({ title: 'Pasoori', artist: '' }), audius('a3', 'Pasoori', 'Ali Sethi'));
  assert.deepEqual([same.title, same.author, same.ref, same.was, same.plays, same.sp], ['Tum Hi Ho', 'Arijit Singh', 'a1', keyOf(name), undefined, '4cOdK2wGLETKBW3PvgPWqT'], 'the same song, however it’s written');
  assert.deepEqual([other.title, other.author, other.plays], ['Tum Hi Ho', 'Arijit Singh', ['Tum Hi Ho (Cover)', 'Lofi Boy']]);
  assert.deepEqual([nobody.author, nobody.plays], ['Ali Sethi', undefined], 'a list that doesn’t say who it’s by takes the word of the song');
  assert.deepEqual(forServer(other), { src: 'audius', ref: 'a2', want: { title: 'Tum Hi Ho', author: 'Arijit Singh' } }, 'the room hears what was wanted, so it can be swapped there too');
});

test('YouTube videos that an older version put into lists by itself are names again; chosen ones stay', async () => {
  const was = keyOf(toFind({ title: 'Kesariya', artist: 'Arijit Singh' })), bare = keyOf(toFind({ title: 'Pasoori', artist: '' }));
  const { library } = await opened({ liked: [video('dQw4w9WgXcQ', 'Kesariya', { author: 'Arijit Singh', was, sp: '6VBhH7CyP56BXjp8VsDFPZ', at: 5 }), video('kJQP7kiw5Fk', 'Despacito')], playlists: [{ id: 'p', name: 'Road trip', items: [video('5Eqb_-j3FDA', 'Pasoori', { was: bare }), video('JGwWNGJdvx8', 'Kesariya', { author: 'Arijit Singh', was, picked: 1 })] }] });
  const [found, pasted] = library().liked, [bareOne, chosen] = library().playlists[0].items;
  assert.deepEqual([found.src, found.title, found.author, found.sp, found.at, keyOf(found)], ['find', 'Kesariya', 'Arijit Singh', '6VBhH7CyP56BXjp8VsDFPZ', 5, was], 'looked up anew, on Audius, when it’s needed');
  assert.deepEqual([bareOne.src, bareOne.author, keyOf(bareOne)], ['find', '', bare], 'without the channel that the video had brought along');
  assert.deepEqual([pasted.ref, chosen.ref], ['kJQP7kiw5Fk', 'JGwWNGJdvx8'], 'a video somebody liked or chose is theirs');
});

test('what was found counts everywhere the name stands, and a choice of your own is never overruled', async () => {
  const a = toFind({ title: 'Tum Hi Ho', artist: 'Arijit Singh' }), b = toFind({ title: 'Lover', artist: 'Diljit Dosanjh' }), { bringPlaylists, foundSong, library, noMatch } = await opened();
  bringPlaylists([{ name: 'Liked on Spotify', liked: true, items: [a] }, { name: 'Gym', items: [a, b] }], 'spotify');
  const rows = () => [...library().liked, ...library().playlists[0].items].map(t => `${t.src} ${t.title}${t.plays ? ` (${t.plays[0]})` : ''}`);
  assert.deepEqual(rows(), ['find Tum Hi Ho', 'find Tum Hi Ho', 'find Lover']);
  assert.deepEqual(written().playlists[0].items, [['Tum Hi Ho', 'Arijit Singh'], ['Lover', 'Diljit Dosanjh']], 'names alone are kept as short as they come');
  foundSong(keyOf(a), audius('a1', 'Tum Hi Ho', 'Some Guy'), { picked: true });
  foundSong(keyOf(b), null);
  await new Promise(r => setTimeout(r, 600)); // (found songs are written down together)
  assert.deepEqual(rows(), ['audius Tum Hi Ho (Tum Hi Ho)', 'audius Tum Hi Ho (Tum Hi Ho)', 'find Lover']);
  assert.ok(noMatch(library().playlists[0].items[1]));
  foundSong(keyOf(a), audius('a9', 'Tum Hi Ho', 'Somebody Else')); // a search that was still on its way
  await new Promise(r => setTimeout(r, 600));
  assert.deepEqual(library().liked.map(t => t.ref), ['a1']);
  // The list is brought once more, longer than before: nobody has to choose again.
  const c = toFind({ title: 'Kesariya', artist: 'Pritam' });
  const [again] = bringPlaylists([{ name: 'Gym', items: [c, b, a] }], 'spotify');
  assert.deepEqual([library().playlists.length, again.items.map(t => t.ref)], [1, [c.ref, b.ref, 'a1']]);
  // None of what there is: then it's left out, for good.
  foundSong(keyOf(a), null, { picked: true });
  const none = library().liked[0];
  assert.deepEqual([none.src, none.title, none.author, noMatch(none), written().liked[0].at(-1)], ['find', 'Tum Hi Ho', 'Arijit Singh', true, 99999]);
});

test('a room begins with a song of yours that everybody can play, with the phone locked', async () => {
  const can = audius('a1', 'Slow Rain', 'Mira Vale'), cannot = [video('kJQP7kiw5Fk', 'Despacito'), toFind({ title: 'Lover', artist: 'Diljit' }), { src: 'radio', ref: 'r1', title: 'Radio Dhoom', author: '', live: true }, { src: 'file', ref: 'f'.repeat(32), title: 'Demo', author: '' }];
  const liked = await opened({ liked: [...cannot, can], history: [audius('a2', 'Marigold', 'The Terrace')] });
  for (let i = 0; i < 20; i++) assert.equal(liked.toBeginWith().ref, 'a1');
  const heard = await opened({ liked: cannot, history: [cannot[0], audius('a2', 'Marigold', 'The Terrace'), audius('a3', 'Paper Kites', 'Anaya Sen')] });
  assert.equal(heard.toBeginWith().ref, 'a2', 'without one, the last that was heard');
  const nothing = await opened({ liked: cannot });
  assert.equal(nothing.toBeginWith(), null, 'otherwise the server finds one');
  const many = await opened({ liked: [can, audius('a2', 'Marigold', 'The Terrace'), audius('a3', 'Paper Kites', 'Anaya Sen')] });
  assert.ok(new Set(Array.from({ length: 60 }, () => many.toBeginWith().ref)).size > 1, 'and not always the same');
});

test('which links need the screen on', () => {
  for (const s of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtu.be/dQw4w9WgXcQ', ' https://music.youtube.com/watch?v=x', 'https://m.youtube.com/playlist?list=PL1', 'https://www.youtube-nocookie.com/embed/x']) assert.ok(fromYouTube(s), s);
  for (const s of ['https://audius.co/a/b', 'https://open.spotify.com/track/1', 'https://example.com/?u=https://youtube.com/watch?v=1', 'https://youtube.com.example.org/watch', 'youtube songs']) assert.ok(!fromYouTube(s), s);
});

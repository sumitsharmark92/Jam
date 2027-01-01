import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { answerParts, clean, cleanLines, isCorrectGuess, maskTitle } from '../../server/text.js';
import { readLink } from '../../server/sources/index.js';
import { isoToSeconds, playlistId } from '../../server/sources/youtube.js';
import { looksCopied, withoutArtist } from '../../server/sources/audius.js';
import { bucket, windowLimit } from '../../server/limits.js';
import { APP_WORDS, cleanLibrary, pageFor, securityHeaders } from '../../server/http.js';
import { TAPS_AGAIN } from '../../shared/door.js';
import { card, leadOn, write } from '../../server/invite.js';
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
test('and with what the way out to Spotify and Swap need: where a song is there, what was chosen by hand, and what had no match', () => {
  const SP = '4uLU6hMCjMI75M1A2tKUQC', [p] = cleanLibrary({ playlists: [{ id: 'a', name: 'Road trip', from: 'Spotify', sp: SP, items: [
    ['Tum Hi Ho', 'Arijit Singh', 262, SP, 20820], ['Pasoori', 'Ali Sethi', 224, 'javascript:alert(1)'], { src: 'audius', ref: 'x', title: 'Found', was: 'find:a~b', picked: true, plays: ['Found (Live)', 'Somebody', 'else'], sp: SP }, { src: 'audius', ref: 'y', title: 'Found', sp: '<b>' }] }] }).playlists;
  assert.equal(p.sp, SP);
  assert.deepEqual(p.items.slice(0, 2), [['Tum Hi Ho', 'Arijit Singh', 262, SP, 20820], ['Pasoori', 'Ali Sethi', 224]]);
  assert.deepEqual([p.items[2].picked, p.items[2].plays, p.items[2].sp, p.items[3].sp], [1, ['Found (Live)', 'Somebody'], SP, undefined]);
});
test('Vercel sends the same security headers as the server', () => {
  const v = JSON.parse(readFileSync('vercel.json', 'utf8')).headers.find(h => h.source === '/(.*)').headers;
  assert.deepEqual(Object.fromEntries(v.map(h => [h.key, h.value])), securityHeaders);
});
test('the first address shows the homepage to somebody new and the app to who comes from one, on Vercel as on the server', () => {
  const [own, first, second] = JSON.parse(readFileSync('vercel.json', 'utf8')).rewrites;
  assert.deepEqual(own, { source: '/', has: [{ type: 'header', key: 'user-agent', value: `.*(?:${TAPS_AGAIN.source}).*` }], destination: '/jam' });
  assert.deepEqual(first, { source: '/', missing: APP_WORDS.map(key => ({ type: 'query', key })), destination: '/welcome' });
  assert.deepEqual(second, { source: '/', destination: '/jam' });
  for (const query of [{}, { utm_source: 'x' }, { fbclid: 'x' }]) assert.equal(pageFor(query), 'welcome');
  for (const query of [{ room: 'ABC234' }, { app: '80000' }, { source: 'app' }, { title: '', text: 'https://youtu.be/x' }, { account: 'forgot' }]) assert.equal(pageFor(query), 'jam');
  // A browser that wants a tap on each page before it may sound gets the app at once, or Start would lead into a silent room.
  const moz = 'Mozilla/5.0', webkit = 'AppleWebKit/605.1.15 (KHTML, like Gecko)', chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0';
  for (const [agent, page] of Object.entries({
    [`${moz} (iPhone; CPU iPhone OS 18_5 like Mac OS X) ${webkit} Version/18.5 Mobile/15E148 Safari/604.1`]: 'jam',
    [`${moz} (iPhone; CPU iPhone OS 18_5 like Mac OS X) ${webkit} CriOS/140.0 Mobile/15E148 Safari/604.1`]: 'jam',
    [`${moz} (Macintosh; Intel Mac OS X 10_15_7) ${webkit} Version/18.5 Safari/605.1.15`]: 'jam', // a Mac, or an iPad
    [`${moz} (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0`]: 'jam',
    [`${moz} (Linux; Android 15; Pixel 9) ${chrome} Mobile Safari/537.36`]: 'welcome',
    [`${moz} (Linux; Android 15; SM-S921B) ${chrome.replace('Chrome', 'SamsungBrowser/28.0 Chrome')} Mobile Safari/537.36`]: 'welcome',
    [`${moz} (Macintosh; Intel Mac OS X 10_15_7) ${chrome} Safari/537.36`]: 'welcome',
    [`${moz} (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36 Edg/140.0`]: 'welcome',
  })) { assert.equal(pageFor({}, agent), page, agent); assert.equal(new RegExp(`^${own.has[0].value}$`).test(agent), page === 'jam', agent); }
  // What the installed app and other apps open has one of those words in it.
  const { start_url: start, share_target: share, shortcuts = [] } = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')), asked = url => Object.fromEntries(new URL(url, 'https://x').searchParams);
  for (const url of [start, ...shortcuts.map(s => s.url)].filter(u => new URL(u, 'https://x').pathname === '/')) assert.equal(pageFor(asked(url)), 'jam', url);
  assert.ok(Object.values(share.params).filter(v => typeof v === 'string').some(v => APP_WORDS.includes(v)), 'a shared song');
});

test('an invite link’s page has the room in it, whatever the room is called', () => {
  const page = ['src/index.html', 'src/features/join/join.html'].map(f => readFileSync(f, 'utf8')).join('\n'), code = 'ABC234';
  const head = card({ title: 'Join “<b>$&” on OneMeet', desc: 'a "quote"', image: 'https://x.example/a.jpg', url: `https://y.example/r/${code}` });
  const room = { name: '<img src=x onerror=alert(1)> $& $1', host: '<b>Asha"', description: 'Old & gold.', now: { title: 'Slow <Rain>', author: 'Mira', playing: true }, people: 2, play: true, plan: null };
  const inside = (out, id) => new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(out)[1], one = write(page, { code, head, room, cover: 'https://x.example/a.jpg?"onload="alert(1)' });
  assert.equal(inside(one, 'joinName'), '&lt;img src=x onerror=alert(1)&gt; $&amp; $1');
  assert.equal(inside(one, 'joinHost'), '&lt;b&gt;Asha&quot; invited you to');
  assert.equal(inside(one, 'joinLine'), 'Old &amp; gold. Playing Slow &lt;Rain&gt; by Mira. 2 people are listening. You can play, pause and change songs there too.');
  assert.ok(one.includes(`<dialog id="joinDialog" data-room="${code}" class="join"`) && one.includes('id="joinCover"><span class="pic"><img src="https://x.example/a.jpg?&quot;onload=&quot;alert(1)" alt=""'));
  assert.deepEqual([one.match(/<title>/g).length, one.match(/og:title/g).length, one.includes('rel="canonical"'), one.includes('Join “&lt;b&gt;$&amp;”')], [1, 1, false, true], 'one card, and it’s this room’s');
  // A live server that's a version behind says only its name and the song.
  const old = write(page, { code, head, room: { name: 'Terrace', now: room.now } });
  assert.deepEqual([inside(old, 'joinHost'), inside(old, 'joinLine')], ['You’re invited to', 'Playing Slow &lt;Rain&gt; by Mira.']);
  // A party: when it is, only the phone can say. Ten minutes before the start it's an ordinary room.
  const now = Date.UTC(2027, 0, 1), party = min => write(page, { code, head, now, room: { ...room, now: null, plan: { at: now + min * 60000, started: false } } });
  assert.deepEqual([inside(party(60), 'joinGo'), inside(party(60), 'joinLine'), inside(party(5), 'joinGo')], ['I’m coming', '&nbsp;', 'Join']);
  assert.ok(party(60).includes(`data-at="${now + 3600000}"`) );
  const hidden = (out, id) => new RegExp(`id="${id}"[^>]*`).exec(out)[0].includes(' hidden');
  assert.deepEqual([one, party(60), party(5)].map(out => ['joinDate', 'joinComing', 'joinIn'].map(id => hidden(out, id))), [[true, true, true], [false, false, false], [false, false, true]], 'every button is where it stays');
  assert.equal(inside(write(page, { code, head, room, guest: true }), 'joinGo'), 'Add songs');
  // Nobody can say what the room is like right now. And without a built page, a small one leads on.
  assert.equal(inside(write(page, { code, head, room: null }), 'joinName'), 'You’re invited');
  assert.match(leadOn(head, `/?room=${code}&t="x`), /content="0;url=\/\?room=ABC234&amp;t=&quot;x"/);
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

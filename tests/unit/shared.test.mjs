// The small things that the live server and the page say in the same words: lights, invitations, whose phone it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freeLight, friendOf, HEARTS, lookOf } from '../../shared/looks.js';
import { comingFirst, inviteButton, inviteWords, quietLine, songOf, songWord, TRUST } from '../../shared/invite.js';
import { lacks, phonesOf } from '../../shared/phones.js';

test('whoever never picked a light gets one that nobody in the room has', () => {
  for (const own of HEARTS) assert.equal(freeLight(own, HEARTS.filter(h => h !== own)), own, 'their own, as long as it’s free');
  assert.equal(freeLight(HEARTS[6], [HEARTS[6], HEARTS[7], HEARTS[0]]), HEARTS[1], 'or else the next one round');
  assert.equal(freeLight(HEARTS[3], HEARTS), HEARTS[3], 'with more people than lights, their own');
  assert.equal(freeLight('🦊', []), HEARTS[lookOf({ face: '🦊' })], 'a face from before there were lights');
  const room = [];
  for (let i = 0; i < 8; i++) room.push(freeLight(HEARTS[2], room));
  assert.equal(new Set(room).size, 8, 'eight people, eight lights');
});

test('nobody on the first screen looks like you', () => {
  for (let light = 1; light <= 8; light++) for (let you = 1; you <= 8; you++) assert.equal(friendOf(light, you).includes(`who-${you}.`), false);
  assert.equal(friendOf(1, 4), '/stage/who-1.webp');
  assert.equal(friendOf(5, 5), '/stage/also-5.webp');
});

test('the song in an invite link: only what every phone can find by itself', () => {
  for (const t of [{ src: 'audius', ref: 'D7KyD' }, { src: 'radio', ref: '960cf833-0601-11e8-ae97-52543be04c81' }, { src: 'youtube', ref: 'dQw4w9WgXcQ' }]) assert.deepEqual(songOf(songWord(t)), t);
  for (const t of [null, undefined, { src: 'file', ref: 'abc' }, { src: 'copy', ref: 'abc' }, { src: 'find', ref: 'slow rain~' }, { src: 'spotify', ref: '4uLU6hMCjMI75M1A2tKUQC' }, { src: 'audius', ref: '' }]) assert.equal(songWord(t), '', JSON.stringify(t));
  assert.equal(songWord({ src: 'audius', ref: 'D7KyD', hidden: true }), '', 'a song that’s being guessed isn’t given away');
  for (const text of ['', undefined, 'audius', 'audius.', 'audius:abc', 'audius.a b', 'audius.<b>', `audius.${'a'.repeat(61)}`, 'file.abc', 'https://evil.example/audius.abc', 'audius.abc.def']) assert.equal(songOf(text), null, String(text));
});

test('the words of an invitation', () => {
  const room = { host: 'Priya', people: 1, now: { title: 'Slow Rain', author: 'Mira Vale', playing: true }, play: true };
  assert.deepEqual(inviteWords(room), { host: 'Priya invited you to', line: 'Playing Slow Rain by Mira Vale. 1 person is listening. You can play, pause and change songs there too.' });
  assert.equal(inviteWords({}).line, 'No music yet.');
  assert.match(inviteWords(room, true).line, /^Add songs and vote\./);
  assert.deepEqual([inviteButton(false, false), inviteButton(true, false), inviteButton(false, true)], ['Join', 'I’m coming', 'Add songs']);
  assert.deepEqual([comingFirst({ at: 700000 }, 0), comingFirst({ at: 500000 }, 0), comingFirst({ at: 700000, started: true }, 0), comingFirst(null, 0)], [true, false, false, false]);
  assert.deepEqual([quietLine(false), quietLine(true)], [TRUST, 'Any name. Nothing to remember.'], 'what becomes of a name is said once');
});

test('whose phone is without the song', () => {
  const say = (...names) => `${phonesOf(names)} ${lacks(names)} this song.`;
  assert.equal(say('Priya'), 'Priya’s phone doesn’t have this song.');
  assert.equal(say('Priya', 'Kabir'), 'Priya’s and Kabir’s phones don’t have this song.');
  assert.equal(say('Priya', 'Kabir', 'Zoya', 'Om'), 'Priya’s phone and 3 more don’t have this song.');
  assert.equal(say(''), 'A friend’s phone doesn’t have this song.');
});

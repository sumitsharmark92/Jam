import test from 'node:test';
import assert from 'node:assert/strict';
import { HANDOVER_MS, endsAt, positionAt, project, takeTurns, upcoming } from '../../shared/timeline.js';

const song = (id, duration = 100) => ({ id, duration, title: `Song ${id}` });
const T = 1_000_000;
const play = (over = {}) => ({ media: song(1), playing: true, position: 0, at: T, ...over });

test('position moves with the clock, and waits for a start in the future', () => {
  assert.equal(positionAt(play(), T + 5000), 5);
  assert.equal(positionAt(play({ position: 30 }), T + 5000), 35);
  assert.equal(positionAt(play({ at: T + 900 }), T), 0);
  assert.equal(positionAt(play({ playing: false, position: 12 }), T + 60000), 12);
});
test('a song hands over just before it ends', () => {
  assert.equal(endsAt(play()), T + 100000 - HANDOVER_MS);
  assert.equal(endsAt(play({ position: 40 })), T + 60000 - HANDOVER_MS);
});
test('radio, paused rooms, mystery clips and unknown lengths never end by themselves', () => {
  assert.equal(endsAt(play({ media: { id: 1, live: true } })), Infinity);
  assert.equal(endsAt(play({ playing: false })), Infinity);
  assert.equal(endsAt(play({ media: { ...song(1), hidden: true } })), Infinity);
  assert.equal(endsAt(play({ media: { id: 1, duration: 0 } })), Infinity);
});
test('nothing changes before the end', () => {
  const r = project(play(), { queue: [song(2)], auto: [] }, T + 50000);
  assert.equal(r.play.media.id, 1);
  assert.equal(r.started.length, 0);
  assert.equal(r.queue.length, 1);
});
test('the next song starts exactly when the last one ended, not when someone noticed', () => {
  const end = T + 100000 - HANDOVER_MS;
  const r = project(play(), { queue: [song(2), song(3)], auto: [] }, end + 4321);
  assert.equal(r.play.media.id, 2);
  assert.equal(r.play.at, end);
  assert.equal(positionAt(r.play, end + 4321), 4.321);
  assert.deepEqual(r.queue.map(q => q.id), [3]);
});
test('walks through several songs after a long gap', () => {
  const r = project(play(), { queue: [song(2, 60), song(3, 60), song(4, 60)], auto: [] }, T + 100000 + 60000 + 5000);
  assert.equal(r.play.media.id, 3);
  assert.deepEqual(r.started.map(s => s.id), [2, 3]);
});
test('people’s songs play before autoplay picks', () => {
  const lists = { queue: [song(2, 50)], auto: [song(9, 50)] };
  assert.equal(project(play(), lists, T + 101000).play.media.id, 2);
  assert.equal(project(play(), lists, T + 151000).play.media.id, 9);
});
test('stops at the end when nothing is left', () => {
  const r = project(play(), { queue: [], auto: [] }, T + 200000);
  assert.equal(r.finished, true);
  assert.equal(r.play.playing, false);
  assert.equal(r.play.position, 100);
});
test('repeat one loops the same song', () => {
  const r = project(play(), { queue: [song(2)], auto: [] }, T + 250000, 'one');
  assert.equal(r.play.media.id, 1);
  assert.equal(r.queue.length, 1);
  assert.ok(positionAt(r.play, T + 250000) < 100);
});
test('repeat all puts finished songs at the end', () => {
  const r = project(play(), { queue: [song(2), song(3)], auto: [] }, T + 101000, 'all');
  assert.equal(r.play.media.id, 2);
  assert.deepEqual(r.queue.map(q => q.id), [3, 1]);
});
test('inputs are never changed', () => {
  const lists = { queue: [song(2), song(3)], auto: [song(4)] }, p = play();
  const before = JSON.stringify([lists, p]);
  project(p, lists, T + 400000, 'all'); project(p, lists, T + 400000);
  assert.equal(JSON.stringify([lists, p]), before);
});
test('a server and a phone that was offline reach the same answer', () => {
  const lists = { queue: Array.from({ length: 12 }, (_, i) => song(i + 2, 30 + i * 7)), auto: [] };
  for (const gap of [1000, 99800, 131000, 400000, 777777]) {
    const direct = project(play(), lists, T + gap);
    // the server settles song by song
    let p = play(), l = lists;
    for (let t = T; t <= T + gap; t += 997) { const r = project(p, l, t); p = r.play; l = r; }
    const stepped = project(p, l, T + gap);
    assert.equal(stepped.play.media.id, direct.play.media.id);
    assert.ok(Math.abs(stepped.play.at - direct.play.at) < 1e-6);
  }
});
test('take turns: one song each, the current person goes last', () => {
  const q = (id, byPid) => ({ id, byPid });
  const order = takeTurns([q(1, 'a'), q(2, 'a'), q(3, 'a'), q(4, 'b'), q(5, 'c'), q(6, 'b')], 'a').map(x => x.id);
  assert.deepEqual(order, [4, 5, 1, 6, 2, 3]);
});
test('upcoming lists what plays next in every repeat mode', () => {
  const room = { media: song(1), queue: [song(2)], auto: [song(3)], settings: { repeat: 'off' } };
  assert.deepEqual(upcoming(room).map(x => x.id), [2, 3]);
  assert.deepEqual(upcoming({ ...room, settings: { repeat: 'one' } }).map(x => x.id), [1]);
  assert.deepEqual(upcoming({ media: song(1), queue: [], auto: [], settings: { repeat: 'all' } }).map(x => x.id), [1]);
});

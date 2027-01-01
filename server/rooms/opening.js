// The first song. Nobody walks into silence: a room that's started begins with a song, and a friend who comes by the link hears the
// song it was sent with when nothing is on. So there's something to hear, and to move to, before anybody has searched for anything.
import * as sources from '../sources/index.js';
import { config } from '../config.js';
import { can, canControl, exclusive, gameOn, newItemId, rooms, touch } from './model.js';
import { makeItem, playNext, startMedia } from './playback.js';
import { groupPicks } from './taste.js';
import { waiting } from './plan.js';
import { order } from './queue.js';
import { broadcast } from './state.js';

/** Something the people here like, or what's popular this week. */
export async function opener(room) {
  const [pick] = (await groupPicks(room, 1).catch(() => ({ picks: [] }))).picks;
  if (pick) { const song = { ...pick }; delete song.fans; delete song.near; return song; }
  const list = await sources.browse('trending').catch(() => []) || [];
  return list[config.fakeMusic ? 0 : Math.floor(Math.random() * Math.min(10, list.length))] || null;
}

/** Nothing is on. A song that has played to its end counts as silence; one that somebody paused doesn't, nor does somebody who's
 *  on air. */
const silent = room => !gameOn(room) && !waiting(room) && !room.reels && !room.sharerId && !room.show
  && (!room.media || (!room.playing && !room.parked && !room.queue.length && !!room.media.duration && room.position >= room.media.duration - 1));
const knows = (room, key) => [room.media, ...room.queue, ...room.pending, ...room.history].some(t => t?.key === key); // (what autoplay has picked may never come)

/** `named`: { src, ref }, the song in the link, or one that whoever starts the room likes. Without it the room's last song comes
 *  again, and without that what's popular. While there's music, the song in the link only waits its turn, and only if it hasn't
 *  been here yet. A link can be written by anybody, so a song that's new here counts only from somebody who may add songs. */
export async function breakSilence(room, user, named = null, { starting = false } = {}) {
  const key = named ? `${named.src}:${named.ref}` : '', isNew = !!key && !knows(room, key), fits = t => (t && (t.bg || room.settings.source !== 'audio') ? t : null);
  if (!silent(room) && (!isNew || starting)) return;
  const may = can(room, user.clientId, 'add') && (!room.settings.approval || canControl(room, user.clientId));
  const asked = key && (!isNew || may) ? fits(await sources.track(named.src, named.ref).catch(() => null)) : null;
  const last = room.media && !['file', 'copy'].includes(room.media.src) ? fits(room.media) : null; // (a file needs the phone it's on)
  const song = asked || (silent(room) && !room.queue.length ? last || fits(await opener(room)) : null);
  await exclusive(room, () => {
    if (rooms.get(room.code) !== room) return;
    if (silent(room) && room.queue.length) playNext(room); // a song that came while somebody was on air, or showed their screen
    else if (silent(room)) {
      if (song) startMedia(room, song === last ? { ...last, id: newItemId(), votes: [] } : makeItem(song, starting && asked ? user : null, asked ? {} : { auto: true }));
      return;
    }
    if (!asked || starting || gameOn(room) || knows(room, key) || room.queue.some(q => q.byPid === user.pid)) return; // (one from each, however often they come)
    room.auto = room.auto.filter(t => t.key !== key);
    room.queue.push(makeItem(asked, user));
    order(room);
    touch(room);
    broadcast(room, 'queue', 'queue');
  });
}

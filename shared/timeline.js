// The room's timeline. The server and every browser run this same code, so they always agree on which
// song should be playing and where in it the room is, even when a phone is offline for a while.
//
// A "play" is { media, playing, position, at }:
//   position  seconds into the song at the moment `at`
//   at        server time in ms. It can be slightly in the future, so everyone starts together.

/** The next song starts this long before the current one ends. The audio element then never reaches
 *  its end, which matters: some phones stop a page whose audio has ended while the screen is locked. */
export const HANDOVER_MS = 300;
/** Head start before a new song or a resume, so every device can load and start at the same moment. */
export const LEAD_NEW_MS = 900;
export const LEAD_RESUME_MS = 250;

/** Where the room is in the song at `now` (server time). */
export function positionAt(play, now) {
  if (!play) return 0;
  return play.playing ? play.position + Math.max(0, now - play.at) / 1000 : play.position;
}

/** When the current song hands over to the next one. Infinity for live radio, paused rooms and unknown lengths. */
export function endsAt(play) {
  const m = play?.media;
  if (!play?.playing || !m || m.live || m.hidden || !(m.duration > 0)) return Infinity;
  return play.at + Math.max(0, m.duration - play.position) * 1000 - Math.min(HANDOVER_MS, m.duration * 100);
}

/**
 * Walks the timeline forward to `now`: which song should be on, and what's left in the queue.
 * Pure: never changes its inputs. `lists` is { queue, auto }; auto holds the autoplay picks,
 * which only play once people's own songs have run out.
 */
export function project(play, lists, now, repeat = 'off') {
  let cur = { media: play.media, playing: play.playing, position: play.position, at: play.at };
  let queue = lists.queue || [], auto = lists.auto || [];
  const started = [];
  let finished = false;
  for (let guard = 0; guard < 500; guard++) {
    const end = endsAt(cur);
    if (end === Infinity || now < end) break;
    if (repeat === 'one') {
      const loop = Math.max(1000, cur.media.duration * 1000 - HANDOVER_MS);
      const loops = Math.floor((now - end) / loop);
      cur = { ...cur, position: 0, at: end + loops * loop };
      started.push(cur.media);
      break;
    }
    let next;
    if (repeat === 'all') {
      const round = [...queue, cur.media];
      next = round[0];
      queue = round.slice(1);
    } else if (queue.length) { next = queue[0]; queue = queue.slice(1); }
    else if (auto.length) { next = auto[0]; auto = auto.slice(1); }
    if (!next) { cur = { ...cur, playing: false, position: cur.media.duration, at: end }; finished = true; break; }
    cur = { media: next, playing: true, position: 0, at: end };
    started.push(next);
  }
  return { play: cur, queue, auto, started, finished };
}

/** What plays after the current song, in order (people's songs, then autoplay). */
export function upcoming(room) {
  if (room.settings?.repeat === 'one' && room.media) return [room.media];
  const list = [...(room.queue || []), ...(room.auto || [])];
  return !list.length && room.settings?.repeat === 'all' && room.media ? [room.media] : list;
}

/** Take-turns order: one song from each person in rotation, starting after whoever is playing now. */
export function takeTurns(queue, currentPid) {
  const people = [];
  const by = new Map();
  for (const q of queue) {
    const k = q.byPid || '';
    if (!by.has(k)) { by.set(k, []); people.push(k); }
    by.get(k).push(q);
  }
  // Whoever has the current song goes to the back of this round.
  const i = people.indexOf(currentPid);
  if (i >= 0) people.push(...people.splice(i, 1));
  const out = [];
  while (out.length < queue.length) for (const k of people) { const q = by.get(k).shift(); if (q) out.push(q); }
  return out;
}

// Pins: reactions and remarks stay on a song at the second they were sent. Play it again and they come back.
import { positionAt } from '../../shared/timeline.js';
import { cut } from '../text.js';
import { gameOn } from './model.js';

const SONGS = 12;      // how many songs keep their pins
const REACTIONS = 90;  // for each song: different moments with a reaction
const REMARKS = 30;    // and written remarks

/** The second of the song someone means. What they say, if it fits with where the room is; else where the room is.
 *  null when there's nothing to pin to: radio, a game, or no music. */
export function momentIn(room, said) {
  const m = room.media;
  if (!m || m.live || m.hidden || gameOn(room) || !(m.duration > 0)) return null;
  const now = positionAt(room, Date.now()), t = Number(said);
  return tenth(said != null && Number.isFinite(t) && Math.abs(t - now) < 8 ? t : now, m);
}
const tenth = (t, m) => Math.max(0, Math.min(m.duration, Math.round(t * 10) / 10));

/** The song and second a written remark belongs to. People take a while to type, so the song may be over by now. */
export function remarkAt(room, pin) {
  const m = pin && [room.media, ...room.history.slice(0, 5)].find(x => x && x.id === pin.id && !x.hidden && !x.live && x.duration > 0);
  return m && Number.isFinite(Number(pin.at)) ? { key: m.key, title: m.title, t: tenth(Number(pin.at), m) } : null;
}

function listFor(room, key) {
  const list = room.pins[key] || [];
  delete room.pins[key]; // newest songs last, so the oldest go first
  const keys = Object.keys(room.pins);
  for (const old of keys.slice(0, Math.max(0, keys.length - SONGS + 1))) delete room.pins[old];
  room.pins[key] = list;
  return list;
}
const sorted = list => list.sort((a, b) => a.t - b.t);

/** One reaction. The same one within the same second only counts up. */
export function pinReaction(room, { key, t, emoji, by }) {
  const list = listFor(room, key), sec = Math.round(t), same = list.find(p => p.e === emoji && Math.round(p.t) === sec);
  if (same) { same.n++; if (same.by !== by) same.by = ''; return; } // several people: no single name any more
  list.push({ t, e: emoji, n: 1, by });
  const marks = list.filter(p => p.e);
  if (marks.length > REACTIONS) list.splice(list.indexOf(marks.reduce((a, b) => (b.n < a.n ? b : a))), 1);
  sorted(list);
}
export function pinRemark(room, { key, t }, msg) {
  const list = listFor(room, key);
  list.push({ t, id: msg.id, text: cut(msg.text.replace(/\s+/g, ' '), 140), name: msg.name, pid: msg.pid, face: msg.face, photo: msg.photo });
  const remarks = list.filter(p => p.id);
  if (remarks.length > REMARKS) list.splice(list.indexOf(remarks[0]), 1);
  sorted(list);
}
export function unpin(room, id) { for (const k of Object.keys(room.pins)) room.pins[k] = room.pins[k].filter(p => p.id !== id); }

/** What browsers get: the pins of the song that's on. */
export const pinsNow = room => (room.media && !room.media.hidden ? { key: room.media.key, list: room.pins[room.media.key] || [] } : { key: '', list: [] });

/** The few seconds of the session that got the most reactions, for the recap. */
export function bestMoment(room) {
  let best = null;
  for (const [key, list] of Object.entries(room.pins)) {
    const song = room.stats.songs[key];
    if (!song) continue;
    for (const from of list) {
      const near = list.filter(p => p.t >= from.t && p.t < from.t + 6), count = near.reduce((n, p) => n + (p.n || 2), 0);
      if (count < 3 || (best && count <= best.count)) continue;
      const top = near.filter(p => p.e).sort((a, b) => b.n - a.n)[0];
      best = { title: song.title, at: Math.floor(from.t), count, emoji: top?.e || '' };
    }
  }
  return best;
}

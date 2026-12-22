// Group picks: songs that fit the people in the room, and why. It only knows the likes people chose to add.
// They're kept apart from the room (they'd make every save heavy) and count only while that person is here.
import * as store from '../store.js';
import * as sources from '../sources/index.js';
import { clean, normalize } from '../text.js';
import { config } from '../config.js';
import { net, allUsers, hooks } from './model.js';

const MAX_SONGS = 60;
const SOURCES = ['audius', 'jamendo', 'youtube'];

/** The likes a browser sent, cut down to what's needed and trusted as nothing more than a wish list. */
export function cleanLikes(songs) {
  const seen = new Set();
  return (Array.isArray(songs) ? songs.slice(0, 200) : []).map(s => ({ src: s?.src, ref: String(s?.ref || ''), title: clean(s?.title, 120), author: clean(s?.author, 80) }))
    .filter(s => SOURCES.includes(s.src) && /^[\w-]{3,40}$/.test(s.ref) && s.title && !seen.has(`${s.src}:${s.ref}`) && seen.add(`${s.src}:${s.ref}`)).slice(0, MAX_SONGS);
}

/**
 * Puts everyone's likes together. people: [{ pid, name, songs }], newest likes first.
 * First what two or more people share (the same song, or the same artist), then each person's own in turn, so nobody is left out.
 * Returns [{ src, ref, title, author, fans: [names], near: [names who like the artist] }].
 */
export function blend(people, { not = new Set(), max = 8 } = {}) {
  const songs = new Map(), artists = new Map();
  for (const p of people) p.songs.forEach((s, i) => {
    const artist = normalize(s.author), same = `${normalize(s.title)}|${artist}`; // two uploads of one song count as one
    const x = songs.get(same) || { ...s, artist, fans: new Map(), fresh: 0 };
    x.fans.set(p.pid, p.name);
    x.fresh = Math.max(x.fresh, 1 - i / p.songs.length);
    songs.set(same, x);
    if (artist) artists.set(artist, (artists.get(artist) || new Map()).set(p.pid, p.name));
  });
  const all = [...songs.values()].filter(x => !not.has(`${x.src}:${x.ref}`)).map(x => {
    const near = [...(artists.get(x.artist) || [])].filter(([pid]) => !x.fans.has(pid)).map(([, name]) => name);
    return { ...x, near, score: (x.fans.size - 1) * 3 + near.length * 1.2 + x.fresh * 0.5 };
  }).sort((a, b) => b.score - a.score);
  const out = [], perArtist = new Map();
  const take = x => {
    if (out.includes(x) || out.length >= max) return false;
    const n = perArtist.get(x.artist) || 0;
    if (x.artist && n >= 2) return false;
    perArtist.set(x.artist, n + 1);
    return out.push(x);
  };
  for (const x of all) if (x.fans.size > 1 || x.near.length) { if (out.length < Math.ceil(max * 0.75)) take(x); } // leave room for everyone's own
  for (let round = 0; round < max && out.length < max; round++) for (const p of people) { const x = all.find(y => y.fans.has(p.pid) && !out.includes(y) && (perArtist.get(y.artist) || 0) < 2); if (x) take(x); }
  return out.map(({ src, ref, title, author, fans, near }) => ({ src, ref, title, author, fans: [...fans.values()], near }));
}

/** Everyone here who added their likes. */
async function tastes(room, users) {
  const all = await store.tastes(room.code).catch(() => null) || room.tastes;
  const here = new Map(users.map(u => [u.pid, u]));
  return [...all].filter(([pid]) => here.has(pid)).map(([pid, songs]) => ({ pid, name: here.get(pid).name, songs })).filter(p => p.songs.length);
}
/** Real songs for this room, looked up again at their source, each with the reason. */
export async function groupPicks(room, max = 8) {
  const people = await tastes(room, await allUsers(room));
  if (!people.length) return { shared: [], picks: [] };
  const shared = people.map(p => p.pid);
  const not = new Set([room.media?.key, ...room.queue.map(q => q.key), ...room.history.slice(0, 12).map(h => h.key)].filter(Boolean));
  const wanted = blend(people, { not, max: max + 6 }), picks = [];
  for (let i = 0; i < wanted.length && picks.length < max; i += 6) {
    const found = await Promise.all(wanted.slice(i, i + 6).map(w => sources.track(w.src, w.ref).catch(() => null)));
    found.forEach((t, j) => { if (t && picks.length < max && (room.settings.source !== 'audio' || t.bg)) picks.push({ ...t, fans: wanted[i + j].fans, near: wanted[i + j].near }); });
  }
  return { shared, picks };
}

const card = t => ({ src: t.src, ref: t.ref, type: t.type, title: t.title, author: t.author || '', duration: t.duration || 0, art: t.art || '', page: t.page || '', bg: t.bg !== false, fans: t.fans, near: t.near });
export function register(on) {
  const news = async r => {
    r.picks = null;
    net.io.to(r.code).emit('taste', { shared: (await tastes(r, await allUsers(r))).map(p => p.pid) });
    hooks.tastes(r); // autoplay chooses again
  };
  on('taste:add', async (r, p, reply, user) => {
    const songs = cleanLikes(p.songs);
    if (!songs.length) return reply({ ok: false, error: 'Like a few songs first: tap the heart while one plays.' });
    r.tastes.set(user.pid, songs);
    await store.setTaste(r.code, user.pid, songs).catch(() => {});
    await news(r);
    reply({ ok: true, count: songs.length });
  }, { own: true });
  on('taste:remove', async (r, p, reply, user) => {
    r.tastes.delete(user.pid);
    await store.setTaste(r.code, user.pid, null).catch(() => {});
    await news(r);
    reply({ ok: true });
  }, { own: true });
  // Everyone asks at about the same moment (a new song, a new person), so one answer serves them all for a few seconds.
  on('taste:picks', async (r, p, reply) => {
    const max = p.mix ? 12 : 6, key = `${max}|${r.media?.id}|${r.queue.length}|${clean(p.for, 700)}`;
    if (r.picks?.key !== key || Date.now() - r.picks.at > (config.fakeMusic ? 300 : 6000)) r.picks = { key, at: Date.now(), answer: groupPicks(r, max) };
    const { shared, picks } = await r.picks.answer;
    reply({ ok: true, shared, picks: picks.map(card) });
  }, { own: true });
}

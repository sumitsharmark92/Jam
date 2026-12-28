// Covers of songs from people's own phones. Each is a small picture, but a hundred of them are megabytes: too much to send
// and to save with every change. So a song only names its cover (~ and a fingerprint of the picture), the room keeps every
// picture once, and phones fetch the ones they're about to show, a few at a time, so nothing urgent waits behind pictures.
//
// A picture may get lost: the storage was full, or the server restarted. Then a phone that still has it is asked for it.
// Songs from the internet aren't concerned: their cover is an address, and phones load it from there.
import crypto from 'node:crypto';
import * as store from '../store.js';
import { log } from '../log.js';
import { bucket, mayKeep, windowLimit } from '../limits.js';
import { whoAsks } from '../visitors.js';
import { PERM_ERRORS, allUsers, can, net } from './model.js';

const PICTURE = /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/]+={0,2}$/, NAME = /^~[0-9a-f]{16}$/;
/** How each kind of picture starts. What calls itself a picture has to be one. */
const STARTS = { jpeg: /^\xff\xd8\xff/, png: /^\x89PNG\r\n\x1a\n/, webp: /^RIFF[^]{4}WEBPVP8/ };
const MOST = 2e6;    // characters of pictures in one room
const AT_ONCE = 8;   // in one message
const maySend = windowLimit(150e6, 3600 * 1000); // to one address, in an hour. Pictures are what this server sends most of, and free hosts give it little traffic

export function isPicture(art) {
  const kind = typeof art === 'string' && art.length < 30000 && PICTURE.exec(art)?.[1];
  return !!kind && STARTS[kind].test(Buffer.from(art.slice(art.indexOf(',') + 1).slice(0, 24), 'base64').toString('latin1'));
}
const isName = art => typeof art === 'string' && NAME.test(art);
/** Browsers work out the same name from the same picture (src/core/covers.js). */
const nameOf = picture => `~${crypto.createHash('sha256').update(picture).digest('hex').slice(0, 16)}`;
/** What a browser may say about a cover: a picture, or the name of one. */
export const anyCover = art => (isPicture(art) || isName(art) ? art : '');
/** For people outside the room, who can't fetch anything from it. */
export const openly = art => (isName(art) ? '' : art || '');

const songs = room => [room.media, ...room.queue, ...room.auto, ...room.pending, ...room.history].filter(t => isName(t?.art));
/** Without storage, the pictures are kept here. False when there's no space left. */
function hold(room, list) {
  let size = 0;
  for (const p of room.pictures.values()) size += p.length;
  for (const [name, picture] of list) {
    if (room.pictures.has(name)) continue;
    if (size + picture.length > MOST) return false;
    room.pictures.set(name, picture);
    size += picture.length;
  }
  return true;
}
const put = (room, list) => (store.enabled ? store.putCovers(room.code, list, MOST) : hold(room, list));
const drop = (room, keep) => { if (store.enabled) return store.dropCovers(room.code, keep); for (const name of room.pictures.keys()) if (!keep.has(name)) room.pictures.delete(name); };
/** Keeps pictures for this room. When there's no space left, those of songs that are long gone make way. If that isn't
 *  enough, the song simply has no cover. */
async function keep(room, pictures) {
  const list = pictures.map(p => [nameOf(p), p]);
  if (!list.length || !await mayKeep(pictures.reduce((n, p) => n + p.length, 0))) return;
  try { if (!await put(room, list)) { await drop(room, new Set(songs(room).map(t => t.art))); await put(room, list); } } catch (e) { log.warn('covers', { message: e.message }); }
}
/** Songs that came with a picture get its name instead. */
export async function nameCovers(room, tracks) {
  const pictures = [];
  for (const t of tracks) if (isPicture(t.art)) { pictures.push(t.art); t.art = t.artBig = nameOf(t.art); }
  await keep(room, pictures);
}
/** The pictures behind these names, as far as they're still here. */
export async function find(room, names) {
  const list = store.enabled ? await store.getCovers(room.code, names).catch(() => names.map(() => null)) : names.map(n => room.pictures.get(n));
  return Object.fromEntries(names.map((n, i) => [n, list[i]]).filter(([, picture]) => picture));
}
/** Asks a phone that may still have these pictures: whoever added the song, or somebody else in the room. */
async function askAround(room, names, me) {
  const others = (await allUsers(room)).filter(u => u.packed && !u.dropped && u.id !== me.id), asks = new Map();
  if (!others.length) return;
  for (const { art, byPid } of songs(room)) {
    if (!names.includes(art) || [...asks.values()].some(list => list.includes(art))) continue;
    const who = (Math.random() < 0.5 && others.find(u => u.pid === byPid)) || others[Math.floor(Math.random() * others.length)];
    asks.set(who.id, [...asks.get(who.id) || [], art]);
  }
  for (const [id, list] of asks) net.io.to(id).emit('covers:wanted', { names: list });
}

export function register(on) {
  const wait = bucket(60, 5); // every song of a full room at once, and then some
  // `again`: the ones this phone has asked for before. The first time, the picture may still be on its way.
  on('covers:get', async (r, p, reply, user) => {
    if (wait()) return reply({ ok: false });
    const list = x => (x || []).filter(isName).slice(0, AT_ONCE), names = list(p.names);
    const covers = names.length ? await find(r, names) : {}, lost = list(p.again).filter(n => names.includes(n) && !covers[n]);
    if (!maySend(whoAsks(), Object.values(covers).reduce((n, c) => n + c.length, 0))) return reply({ ok: false });
    reply({ ok: true, covers });
    if (lost.length) await askAround(r, lost, user);
  }, { own: true });

  on('covers:put', async (r, p, reply, user) => {
    if (!can(r, user.clientId, 'add')) return reply({ ok: false, error: PERM_ERRORS.add });
    if (r.settings.public) return reply({ ok: false }); // no personal files where strangers can join
    await keep(r, p.covers.filter(isPicture));
    reply({ ok: true });
  }, { own: true });
}

// Guess the Song hides the playing song's link lightly (base64, reversed); this turns it back.
const unscramble = s => {
  try { return new TextDecoder().decode(Uint8Array.from(atob(String(s).split('').reverse().join('')), c => c.charCodeAt(0))); } catch { return ''; }
};
/** The playable form of an item from the server. */
export function playable(m) {
  if (!m?.hidden) return m || null;
  return m.fid ? { ...m, src: 'file', ref: unscramble(m.fid), url: '' } : { ...m, url: unscramble(m.uk) };
}
export const keyOf = t => `${t.src}:${t.ref}`;
/** Known only by its name, from a list somebody brought along. It's looked up when it's needed (features/songs/lookup.js). */
export const unknown = t => t?.src === 'find';
/** What such a song is listed as, also once its music has been found. '' for every other song. */
export const listed = t => t?.was || (unknown(t) ? keyOf(t) : '');
/** The part of a song that's worth keeping in a library or sending back to the server. For songs from a list: what it's listed as
 *  (`was`), what plays, when that's called something else (`plays`), whether somebody chose it (`picked`), where it is in Spotify
 *  (`sp`), and the day when there was no match (`none`). */
export const slim = t => ({
  src: t.src, ref: t.ref, title: t.title, author: t.author || '', duration: t.duration || 0, art: t.src === 'file' ? '' : t.art || '',
  ...(t.live ? { live: true } : {}), ...(t.src === 'link' ? { url: t.url || t.ref } : {}),
  ...(t.was ? { was: t.was } : {}), ...(t.plays ? { plays: t.plays } : {}), ...(t.picked ? { picked: 1 } : {}), ...(t.sp ? { sp: t.sp } : {}), ...(t.none ? { none: t.none } : {}),
});
/** Everything the server needs to add this song. One that was found for a name on a list brings that name along, so that it can be
 *  swapped in the room when it's the wrong one. */
export const forServer = t => (t.src === 'file'
  ? { src: 'file', ref: t.ref, title: t.title, author: t.author, duration: t.duration, size: t.size, mime: t.mime, art: t.art }
  : t.src === 'copy' ? { src: 'copy', ref: t.ref, title: t.title, duration: t.duration }
  : { src: t.src, ref: t.ref, ...(t.was ? { want: { title: t.title, author: t.author || '' } } : {}) });
/** Lives on people's own devices, so it can't be liked or kept in a playlist. */
export const ownFile = t => t?.src === 'file' || t?.src === 'copy';
export const playsLocked = t => t?.src !== 'youtube';

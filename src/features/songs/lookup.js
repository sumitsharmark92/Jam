// Songs known only by name (src 'find'), from playlists people brought along. Each is looked up when it's about to be
// played, once: from then on the playlist holds the real song, under the name it always had.
import { S } from '../../core/state.js';
import { keyOf } from '../../utils/media.js';
import { store } from '../../utils/storage.js';
import { foundSong } from '../library/store.js';

const asked = new Map(); // key -> { at, answer }
export const unknown = t => t?.src === 'find';
// YouTube stops when the phone does something else, so a playlist doesn't go there by itself. Whoever wants the videos says so.
export const videosToo = () => store.get('jam:listvideos') === '1';
export const setVideosToo = yes => store.set('jam:listvideos', yes ? '1' : '0');
/** A song of a brought playlist that was found on YouTube only. (A video somebody chose themselves isn't one.) */
export const onlyVideo = t => t?.src === 'youtube' && !!t.was;
/** Has to be looked at before it can go into the queue. */
export const unsure = t => unknown(t) || (onlyVideo(t) && !videosToo());
/** { track } or { why }: 'tube' (nothing that plays in the background), 'none', 'later' (YouTube's searches are used up for
 *  today), 'off' (it isn't set up) or 'offline'. */
export function lookUp(t, { video = videosToo() } = {}) {
  if (onlyVideo(t) && !video) return Promise.resolve({ why: 'tube' });
  if (!unknown(t)) return Promise.resolve({ track: t });
  if (S.offline) return Promise.resolve({ why: 'offline' });
  const key = keyOf(t), id = `${video ? 'v' : ''}${key}`, had = asked.get(id);
  if (had && Date.now() - had.at < 10 * 60000) return had.answer;
  const answer = fetch(`/api/match?${new URLSearchParams({ title: t.title, artist: t.author || '', ...(video ? {} : { bg: 1 }) })}`).then(r => r.json()).then(r => {
    if (!r.ok) { asked.delete(id); return { why: 'later' }; }
    if (r.track) foundSong(key, r.track);
    return r;
  }).catch(() => { asked.delete(id); return { why: 'offline' }; });
  asked.set(id, { at: Date.now(), answer });
  return answer;
}
export const whyNot = { none: 'couldn’t be found', tube: 'isn’t on Audius', later: 'has to wait: the free searches are used up for now', off: 'isn’t on Audius, and YouTube search isn’t set up here yet', offline: 'can’t be looked up without internet' };

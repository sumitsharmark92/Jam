// Songs known only by name (src 'find'), from playlists people brought along. Each is looked up when it's about to be
// played, once: from then on the playlist holds the real song, under the name it always had.
import { S } from '../../core/state.js';
import { keyOf } from '../../utils/media.js';
import { foundSong } from '../library/store.js';

const asked = new Map(); // key -> { at, answer }
export const unknown = t => t?.src === 'find';
/** { track } or { why }: 'none', 'later' (YouTube's searches are used up for today), 'off' (it isn't set up) or 'offline'. */
export function lookUp(t) {
  if (!unknown(t)) return Promise.resolve({ track: t });
  if (S.offline) return Promise.resolve({ why: 'offline' });
  const key = keyOf(t), had = asked.get(key);
  if (had && Date.now() - had.at < 10 * 60000) return had.answer;
  const answer = fetch(`/api/match?${new URLSearchParams({ title: t.title, artist: t.author || '' })}`).then(r => r.json()).then(r => {
    if (!r.ok) { asked.delete(key); return { why: 'later' }; }
    if (r.track) foundSong(key, r.track);
    return r;
  }).catch(() => { asked.delete(key); return { why: 'offline' }; });
  asked.set(key, { at: Date.now(), answer });
  return answer;
}
export const whyNot = { none: 'couldn’t be found', later: 'has to wait: YouTube’s free searches are used up for today', off: 'isn’t on Audius, and YouTube search isn’t set up here yet', offline: 'can’t be looked up without internet' };

// Songs known only by name, from lists people brought along. Each is looked up once, when it's about to be played or when somebody
// looks at its row. From then on the list holds the real song, under the name it always had. Only Audius is asked, where music goes
// on with the phone locked; a wrong song is worse than none, so when it isn't there the list says "No match", and whoever brought
// it can choose something else (features/swap).
import { S } from '../../core/state.js';
import { keyOf, unknown } from '../../utils/media.js';
import { asListed, foundSong, noMatch } from '../library/store.js';

const asked = new Map(); // key -> { at, answer }
/** { track } or { why }: 'none' (Audius doesn't have it), 'later' (Audius doesn't answer just now) or 'offline'. */
export function lookUp(t) {
  if (!unknown(t)) return Promise.resolve({ track: t });
  if (noMatch(t)) return Promise.resolve({ why: 'none' });
  if (S.offline) return Promise.resolve({ why: 'offline' });
  const key = keyOf(t), had = asked.get(key);
  if (had && Date.now() - had.at < 10 * 60000) return had.answer;
  const answer = fetch(`/api/match?${new URLSearchParams({ title: t.title, artist: t.author || '' })}`).then(r => r.json()).then(r => {
    const why = r.ok && (r.track || r.why === 'none') ? 'none' : 'later';
    if (why === 'later') asked.delete(key); else foundSong(key, r.track || null);
    return r.ok && r.track ? { track: { ...r.track, ...asListed(t, r.track) } } : { why };
  }).catch(() => { asked.delete(key); return { why: 'offline' }; });
  asked.set(key, { at: Date.now(), answer });
  return answer;
}
/** What else it could be, the likeliest first: { list }, or { why } as above. */
export const others = ({ title, author = '' }) => fetch(`/api/match?${new URLSearchParams({ title, artist: author, more: 1 })}`).then(r => r.json())
  .then(r => (r.ok && r.why !== 'later' ? { list: r.candidates } : { why: 'later' })).catch(() => ({ why: 'offline' }));
export const whyNot = { none: 'has no match on Audius', later: 'has to wait: Audius isn’t answering right now', offline: 'can’t be looked up without internet' };

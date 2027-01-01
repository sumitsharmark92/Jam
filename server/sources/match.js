// Finds one particular song: "Tum Hi Ho" by Arijit Singh, from a list somebody brought along. Only on Audius, where songs play with
// the phone locked. A wrong song is worse than none, so it counts only when title and artist are right (people upload their own
// versions there). Otherwise the answer is that there's no match, and people can look through what comes close themselves.
// Words are compared, not letters: "Tum Hi Ho (From "Aashiqui 2")" is still Tum Hi Ho.
import { config } from '../config.js';
import { clean } from '../text.js';
import { log } from '../log.js';
import * as audius from './audius.js';
import * as fake from './fake.js';

/** What a title says besides its name: where it's from, who else sings, which edition. */
const EXTRAS = /\((?:[^()]*)\)|\[(?:[^\]]*)\]|\s[-–—]\s.*$|\b(?:feat|ft|featuring)\b\.?.*$/gi;
const plain = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’`]/g, '');
export const words = s => plain(s).match(/[\p{L}\p{M}\p{N}]+/gu) || [];
/** The name alone. A title that is all extras, like "(I Can't Get No) Satisfaction", keeps enough to go by. */
export const coreTitle = t => { const core = String(t || '').replace(EXTRAS, ' ').replace(/\s+/g, ' ').trim(); return words(core).length ? core : String(t || '').trim(); };
/** "Arijit Singh, Mithoon" is mainly by the first. */
export const mainArtist = a => String(a || '').split(/\s*(?:,|;|\s&\s|\sand\s|\bfeat\b\.?|\bft\b\.?|\sx\s)\s*/i)[0].trim();

// Other people's versions, and versions nobody asked for.
const OTHER = ['remix', 'cover', 'karaoke', 'instrumental', 'slowed', 'reverb', 'lofi', 'nightcore', 'mashup', 'reaction', 'tutorial', 'lesson', '8d', 'sped', 'unplugged', 'live', 'ringtone', 'status', 'teaser', 'trailer', 'jukebox', 'nonstop', 'dj', 'bass', 'boosted', 'female', 'recreated', 'whatsapp', 'guitar', 'piano'];
/** How well a song we found is the one that's wanted: 0 is not at all. */
export function score(found, want) {
  const title = words(coreTitle(want.title)), artists = words(want.artist).filter(w => w.length > 2), asked = new Set([...words(want.title), ...artists]);
  const inTitle = new Set(words(found.title)), by = new Set([...words(found.author), ...inTitle]);
  if (!title.length) return 0;
  const share = title.filter(w => inTitle.has(w)).length / title.length;
  if (share < (title.length < 3 ? 1 : 0.7)) return 0;
  const artist = artists.length ? artists.filter(w => by.has(w)).length / Math.min(artists.length, 2) : 0.5;
  const strange = OTHER.filter(w => inTitle.has(w) && !asked.has(w)).length;
  return Math.max(0, share * 4 + Math.min(1, artist) * 3 - strange * 3 + (found.duration && (found.duration < 60 || found.duration > 720) ? -2 : 0)
    + (/ - topic$/i.test(found.author) ? 1.5 : /official|vevo|music|records|series/i.test(`${found.title} ${found.author}`) ? 0.7 : 0));
}
const ranked = (list, want) => list.map((t, i) => ({ t, s: score(t, want) - i * 0.08 })).sort((a, b) => b.s - a.s);
const best = (list, want, least) => { const [x] = ranked(list, want); return x && x.s >= least ? x.t : null; };
const wanted = asked => ({ title: clean(asked.title, 160), artist: clean(asked.artist, 100) });
/** What Audius has for these words, or null when it doesn't answer. */
const ask = q => audius.search(q, 30).then(list => list.filter(audius.trusted)).catch(e => { if (!e.busy) log.warn('match_failed', { message: e.message }); return null; });

/** { track }, or { track: null, why }: 'none' (it isn't there) or 'later' (nobody could say just now). */
export async function match(asked) {
  const want = wanted(asked);
  if (!words(want.title).length) return { track: null, why: 'none' };
  if (config.fakeMusic) { const t = best(await fake.allSongs(), want, 4); return t ? { track: t } : { track: null, why: 'none' }; }
  const list = await ask(`${coreTitle(want.title)} ${mainArtist(want.artist)}`.trim()), own = list && best(list.slice(0, 14), want, 6.2); // title and artist both right
  return own ? { track: own } : { track: null, why: list ? 'none' : 'later' };
}
/** What else it could be, the likeliest first, for somebody who looks for themselves: everybody's own versions are in it. Null when
 *  nobody could say just now. */
export async function candidates(asked, most = 12) {
  const want = wanted(asked), title = coreTitle(want.title);
  if (!words(want.title).length) return [];
  if (config.fakeMusic) return ranked(await fake.allSongs(), want).slice(0, most).map(x => x.t);
  const [both, alone] = await Promise.all([ask(`${title} ${mainArtist(want.artist)}`.trim()), want.artist ? ask(title) : []]);
  if (!both && !alone) return null;
  const all = [...new Map([...(both || []), ...(alone || [])].map(t => [t.ref, t])).values()];
  return ranked(all, want).slice(0, most).map(x => x.t);
}

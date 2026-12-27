// Finds one particular song: "Tum Hi Ho" by Arijit Singh, from a list somebody brought along. A wrong song is worse than
// none, so Audius counts only when title and artist are right (people upload their own versions there), and YouTube is
// asked for the rest. Words are compared, not letters: "Tum Hi Ho (From "Aashiqui 2")" is still Tum Hi Ho.
import { config } from '../config.js';
import { clean } from '../text.js';
import { log } from '../log.js';
import * as audius from './audius.js';
import * as youtube from './youtube.js';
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
const best = (list, want, least) => list.map((t, i) => ({ t, s: score(t, want) - i * 0.08 })).filter(x => x.s >= least).sort((a, b) => b.s - a.s)[0]?.t || null;

/** The song, or why there is none: 'none' (looked everywhere), 'later' (no more searches today) or 'off' (YouTube isn't set up).
 *  `bg`: only what plays with the phone locked, so YouTube isn't asked. 'tube' then says that others may still have it. */
export async function match(asked) {
  const want = { title: clean(asked.title, 160), artist: clean(asked.artist, 100) };
  const q = `${coreTitle(want.title)} ${mainArtist(want.artist)}`.trim();
  if (!words(want.title).length) return { track: null, why: 'none' };
  if (config.fakeMusic) { const all = [...await fake.allSongs(), ...(asked.bg ? [] : await fake.allVideos())]; const t = best(all, want, 4); return t ? { track: t } : { track: null, why: asked.bg ? 'tube' : 'none' }; }
  let down = false;
  const quiet = p => p.catch(e => { down = true; if (!e.busy) log.warn('match_failed', { message: e.message }); return []; });
  const own = best((await quiet(audius.search(q, 14))).filter(audius.trusted), want, 6.2); // title and artist both right
  if (own) return { track: own };
  if (asked.bg) return { track: null, why: down ? 'later' : 'tube' };
  if (!youtube.enabled()) return { track: null, why: down ? 'later' : 'off' };
  down = false;
  const video = best(await quiet(youtube.search(q, 14, 0.9)), want, 3.4);
  return video ? { track: video } : { track: null, why: down ? 'later' : 'none' };
}

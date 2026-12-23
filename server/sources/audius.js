// Audius: a free, open catalogue where artists upload their own music. Full songs, no key needed,
// and phones may play them with the screen locked. https://docs.audius.co
// Its rule is to always credit the artist, so every song keeps its artist name and a link to its page.
import { config } from '../config.js';
import { clean, httpsUrl } from '../text.js';
import { APP, cached, fetchJson, remember, recall } from './util.js';

// People sometimes upload other artists' recordings there. Titles copied from file-sharing sites and film
// labels are the usual sign: bitrates, website names, file names full of underscores, "latest Hindi songs".
const LOOKS_COPIED = /\b(?:64|96|128|160|192|256|320)\s?k(?:bps)?\b|mp3[_ -]?\d+ ?k|\bfull (?:video|song|audio|album)\b|\blyrical\b|official (?:video|audio|music video)|pagal ?world|dj ?punjab|mr-?jatt|dj ?maza|webmusic|mp3 ?(?:cut|juice|skull|direct)|jukebox|\bt-?series\b|zee music|sony music|\byrf\b|\bvevo\b|\b[\w-]{2,}\.(?:net|com|org|info|xyz|in)\b|\b(?:latest|new|top|best|old) (?:hindi|punjabi|bollywood|tamil|telugu|indian|urdu|english) (?:songs?|hits)\b|(?:[^\W_]+_+){3}|\s_|_\s|\bfrom (?:the )?(?:movie|film)\b|\bfrom \w+ (?:hindi|tamil|telugu|punjabi|malayalam)\b/i;
// Accounts named after a whole genre collect songs; they don't make them.
const COLLECTOR = /^(?:latest |new |best |top |all )?(?:hindi|punjabi|bollywood|tamil|telugu|indian|desi|urdu|haryanvi|bhojpuri)[ _-]?(?:songs?|hits|music|gaane|mp3)(?: \w+)?$/i;
export const looksCopied = (title, uploader = '') => LOOKS_COPIED.test(title) || COLLECTOR.test(uploader.trim());
const NOT_MUSIC = new Set(['Podcasts', 'Audiobooks', 'Comedy', 'Spoken Word']);

// Audius answers about ten questions a second. So they go out one after the other, a little apart, and when it still
// says "too many" (429), they're asked again a moment later.
const GAP_MS = 110;
const wait = ms => new Promise(r => setTimeout(r, ms));
let nextAt = 0;
const turn = () => { const now = Date.now(), at = Math.max(now, nextAt); nextAt = at + GAP_MS; return wait(at - now); };
async function get(path, params = {}) {
  const qs = new URLSearchParams([...Object.entries(params).flatMap(([k, v]) => [v].flat().map(x => [k, x])), ['app_name', APP]]);
  let last;
  for (let round = 0; round < 3; round++) {
    for (const host of config.audiusHosts) {
      await turn();
      try {
        const j = await fetchJson(`${host}/v1${path}?${qs}`, { source: 'audius', headers: config.audiusKey ? { 'x-api-key': config.audiusKey } : {} });
        return { host, data: j.data };
      } catch (e) { last = e; if (e.status === 404 || e.status === 400) throw e; }
    }
    if (last.status !== 429) break;
    await wait(500 * (round + 1) + Math.random() * 400);
  }
  throw last;
}

/** "Fer Bronckers - Doomsday" by Fer Bronckers is just "Doomsday". */
export function withoutArtist(title, artist) {
  if (!artist || !title.toLowerCase().startsWith(artist.toLowerCase())) return title;
  return title.slice(artist.length).match(/^(?:\s+[-–—|]+\s+|\s*[:|]\s*)(\S.*)$/)?.[1] || title;
}
/** A cover's address. Its spare servers come after the #, which browsers never send: src/utils/pictures.js tries them. */
function picture(artwork, ...sizes) {
  const url = httpsUrl(sizes.map(s => artwork?.[s]).find(Boolean)), spare = Array.isArray(artwork?.mirrors) ? artwork.mirrors : [];
  const hosts = [...new Set(spare.map(m => /^https:\/\/([\w.-]{4,80})\/?$/.exec(m)?.[1]).filter(h => h && !url.startsWith(`https://${h}/`)))].slice(0, 3);
  return url && hosts.length ? `${url}#${hosts.join(',')}` : url;
}
function toTrack(t, host) {
  if (!t?.id || !/^[A-Za-z0-9]{3,20}$/.test(t.id)) return null;
  if (t.is_delete || t.is_unlisted || t.is_available === false || t.is_streamable === false || t.is_stream_gated || t.access?.stream === false) return null;
  const title = clean(t.title, 200);
  if (!title || NOT_MUSIC.has(t.genre) || looksCopied(title, t.user?.name)) return null;
  const others = config.audiusHosts.filter(h => h !== host);
  const by = clean(t.user?.name || t.user?.handle, 100);
  const stream = h => `${h}/v1/tracks/${t.id}/stream?app_name=${APP}`;
  return {
    src: 'audius', ref: t.id, type: 'audio', bg: true, title: withoutArtist(title, by),
    author: by, artist: clean(t.user?.id, 20), duration: Math.max(0, Number(t.duration) || 0),
    art: picture(t.artwork, '480x480', '150x150'), artBig: picture(t.artwork, '1000x1000', '480x480'),
    url: stream(host), alt: others.map(stream), page: t.permalink ? `https://audius.co${t.permalink}` : 'https://audius.co',
    genre: clean(t.genre, 40), mood: clean(t.mood, 40), tags: clean(t.tags, 200), bpm: Math.round(Number(t.bpm) || 0),
  };
}
// One copied song, and nothing else by that account is trusted either.
const copiers = new Set();
export const trusted = t => !copiers.has(t.artist);
function toTracks({ data, host }) {
  const list = Array.isArray(data) ? data : [];
  for (const t of list) if (t?.user?.id && looksCopied(clean(t.title, 200), t.user.name)) copiers.add(t.user.id);
  if (copiers.size > 5000) copiers.clear();
  return remember(list.map(t => toTrack(t, host)).filter(t => t && trusted(t)));
}

export const search = (q, limit = 14) => cached(`audius:s:${q.toLowerCase()}`, 10 * 60000,
  async () => toTracks(await get('/tracks/search', { query: q, limit: 30 }))).then(list => list.slice(0, limit));

export const trending = ({ genre = '', time = 'week' } = {}) => cached(`audius:t:${genre}:${time}`, 15 * 60000,
  async () => toTracks(await get('/tracks/trending', { time, limit: 100, ...(genre ? { genre } : {}) })));

/** The most played songs of these moods. */
export const byMood = moods => cached(`audius:m:${moods.join()}`, 60 * 60000,
  async () => toTracks(await get('/tracks/search', { mood: moods, sort_method: 'popular', limit: 100 })));

export async function track(ref) {
  if (!/^[A-Za-z0-9]{3,20}$/.test(ref)) return null;
  const hit = recall('audius', ref);
  if (hit) return hit;
  const { data, host } = await get(`/tracks/${ref}`);
  const t = toTrack(Array.isArray(data) ? data[0] : data, host);
  if (t) remember([t]);
  return t;
}

/** A pasted audius.co/artist/song link. */
export async function fromLink(url) {
  const { data, host } = await get('/resolve', { url });
  const list = (Array.isArray(data) ? data : data?.tracks || [data]).map(t => toTrack(t, host)).filter(Boolean);
  return remember(list);
}

/** Songs that follow well: same genre first, then the same mood. */
export async function similar(item) {
  const byGenre = item.genre ? await trending({ genre: item.genre, time: 'month' }).catch(() => []) : [];
  const all = byGenre.length >= 12 ? byGenre : [...byGenre, ...await trending({ time: 'month' }).catch(() => [])];
  const score = t => (t.genre === item.genre ? 2 : 0) + (t.mood && t.mood === item.mood ? 2 : 0) + (item.bpm && t.bpm && Math.abs(t.bpm - item.bpm) < 12 ? 1 : 0);
  return all.filter(t => t.ref !== item.ref && t.duration >= 80 && t.duration <= 600)
    .map((t, i) => ({ t, s: score(t) - i / 60 })).sort((a, b) => b.s - a.s).map(x => x.t);
}

// One door to every music source. The rest of the server only sees "tracks":
//   { src, ref, type, title, author, duration, art, artBig, url, alt, page, bg, live, genre }
// bg: may keep playing with the phone locked. To add a source, write a file next to this one with
// search(), track() and similar(), then list it in SEARCH and TRACK below.
import { config } from '../config.js';
import { windowLimit } from '../limits.js';
import { log } from '../log.js';
import { clean, httpsUrl } from '../text.js';
import * as audius from './audius.js';
import * as radio from './radio.js';
import * as youtube from './youtube.js';
import * as jamendo from './jamendo.js';
import * as fake from './fake.js';
import { fetchJson, recall, tooMany } from './util.js';
import { asking } from '../visitors.js';

const TRACK = { audius: audius.track, radio: radio.track, youtube: youtube.track, jamendo: jamendo.track };
export const KNOWN_SOURCES = Object.keys(TRACK);
const quiet = (p, what) => p.catch(e => { log.warn('source_failed', { what, message: e.message }); return null; });

export const status = () => ({ songs: true, radio: true, youtube: youtube.enabled() || !!config.fakeMusic, jamendo: jamendo.enabled() });

/** Search everything at once. `kind`: all, songs, radio or videos. A source that's down never hides the others.
 *  `videos: false` leaves YouTube out, so that the app can ask for it apart: songs shouldn't wait for it, and its searches are few.
 *  `typed` means somebody is still typing: the last of the day's searches are for people who pressed Enter. */
export async function search(q, kind = 'all', { videos = true, typed = false } = {}) {
  q = clean(q, 100);
  if (!q) return { songs: [], radio: [], videos: [], down: [] };
  const want = k => (kind === 'all' && (k !== 'videos' || videos)) || kind === k;
  if (config.fakeMusic) { const r = await fake.search(q); return { songs: want('songs') ? r.songs : [], radio: want('radio') ? r.radio : [], videos: want('videos') ? r.videos : [], down: [] }; }
  const [a, j, r, v] = await Promise.all([
    want('songs') ? quiet(audius.search(q, kind === 'songs' ? 28 : 14), 'audius') : [],
    want('songs') ? quiet(jamendo.search(q), 'jamendo') : [],
    want('radio') ? quiet(radio.search(q, kind === 'radio' ? 24 : 6), 'radio') : [],
    want('videos') ? quiet(youtube.search(q, 20, kind === 'all' ? 0.7 : typed ? 0.85 : 1), 'youtube') : [], // the last ones are for people who want a video
  ]);
  return { songs: [...(a || []), ...(j || [])], radio: r || [], videos: v || [], down: [a === null && 'songs', r === null && 'radio', v === null && 'videos'].filter(Boolean) };
}

// ---------- Home and Search shelves ----------
const MOODS = {
  party: ['Energizing', 'Rowdy', 'Excited', 'Upbeat', 'Fiery'], chill: ['Peaceful', 'Easygoing', 'Cool', 'Tender'],
  romance: ['Romantic', 'Sensual', 'Tender', 'Yearning'], focus: ['Peaceful', 'Sophisticated', 'Serious'], sad: ['Melancholy', 'Sentimental', 'Brooding', 'Yearning'],
};
const GENRES = { electronic: 'Electronic', hiphop: 'Hip-Hop/Rap', lofi: 'Lo-Fi', pop: 'Pop', rock: 'Rock', house: 'House', rnb: 'R&B/Soul', ambient: 'Ambient', world: 'World', jazz: 'Jazz', acoustic: 'Acoustic', techno: 'Techno', latin: 'Latin', classical: 'Classical' };
const LANGS = ['hindi', 'punjabi', 'tamil', 'telugu', 'bengali', 'marathi', 'malayalam', 'kannada', 'gujarati', 'english', 'urdu', 'spanish'];
const songLength = t => t.duration >= 60 && t.duration <= 480; // longer ones are mostly DJ mixes; search still finds them
// Audius search matches parts of words, so "desi" finds "Desire" and "hindi" finds the band Hindia. Whole words only.
const DESI = ['bollywood', 'hindi', 'punjabi', 'bhangra', 'desi', 'sitar', 'tabla', 'tamil'];
const IS_DESI = /\b(?:bollywood|hindi|punjabi|bhangra|desi|sitar|tabla|tamil|telugu|marathi|haryanvi|rajasthani|urdu|qawwali|ghazal|indian|hindustani|carnatic|raag|raga|dhol)\b/i;

export async function browse(shelf) {
  const [kind, name = ''] = String(shelf).toLowerCase().split(':');
  if (config.fakeMusic) return kind === 'radio' ? fake.allRadio() : fake.allSongs();
  if (kind === 'trending') return (await audius.trending()).filter(songLength).slice(0, 40);
  if (kind === 'desi') {
    const found = await Promise.all(DESI.map(q => quiet(audius.search(q, 30), 'audius')));
    if (found.every(l => !l)) throw new Error('Audius didn’t answer');
    const lists = found.map(l => (l || []).filter(t => songLength(t) && audius.trusted(t) && IS_DESI.test(`${t.title} ${t.author} ${t.tags}`)));
    const seen = new Set(), perArtist = new Map(), mixed = [];
    for (let i = 0; i < 30; i++) for (const l of lists) {
      const t = l[i], n = t ? perArtist.get(t.author) || 0 : 0;
      if (t && n < 2 && !seen.has(t.ref)) { seen.add(t.ref); perArtist.set(t.author, n + 1); mixed.push(t); } // at most two by the same artist
    }
    return mixed.slice(0, 30);
  }
  if (kind === 'genre' && GENRES[name]) return (await audius.trending({ genre: GENRES[name], time: 'month' })).filter(songLength).slice(0, 40);
  if (kind === 'mood' && MOODS[name]) {
    const [month, played] = await Promise.all([quiet(audius.trending({ time: 'month' }), 'audius'), quiet(audius.byMood(MOODS[name]), 'audius')]);
    if (!month && !played) throw new Error('Audius didn’t answer');
    const fits = list => { const seen = new Set(); return list.filter(t => songLength(t) && MOODS[name].includes(t.mood) && !seen.has(t.ref) && seen.add(t.ref)); };
    const from = Math.floor(Date.now() / 86400000) * 7 % (played?.length || 1), today = played ? [...played.slice(from), ...played.slice(0, from)] : []; // the most played ones hardly change, so start somewhere else every day
    const list = fits([...(month || []), ...today]);
    return (list.length >= 12 ? list : fits([...list, ...(await quiet(audius.trending({ time: 'allTime' }), 'audius') || [])])).slice(0, 40);
  }
  if (kind === 'radio') {
    if (LANGS.includes(name)) return (await radio.byLanguage(name)).slice(0, 40);
    if (name === 'bollywood') { const all = await radio.byTag('bollywood'), home = s => s.country === 'IN'; return [...all.filter(home), ...all.filter(s => !home(s))].slice(0, 40); }
    if (name === 'india' || !name) return (await radio.byCountry('IN')).slice(0, 40);
    if (/^[a-z0-9 ]{2,20}$/.test(name)) return (await radio.byTag(name)).slice(0, 40);
  }
  return null;
}

/** Follows a song's address the way a browser would: does it answer, and may a web page load it early (CORS on every step)? */
async function probe(url) {
  const t0 = Date.now(), steps = [];
  try {
    for (let next = url; next && steps.length < 6;) {
      const r = await fetch(next, { headers: { origin: 'https://jamroom.example', range: 'bytes=0-1' }, redirect: 'manual', signal: AbortSignal.timeout(8000) });
      r.body?.cancel().catch(() => {});
      steps.push({ host: new URL(next).host, status: r.status, cors: r.headers.get('access-control-allow-origin') || '', type: r.headers.get('content-type') || '' });
      next = r.status >= 300 && r.status < 400 ? new URL(r.headers.get('location'), next).href : null;
    }
  } catch (e) { return { ok: false, error: e.message, steps, ms: Date.now() - t0 }; }
  const last = steps.at(-1);
  return { ok: last.status === 200 || last.status === 206, loadsEarly: steps.every(s => s.cors === '*'), steps, ms: Date.now() - t0 };
}
/** A health check for whoever runs the site: one real song and a few stations, checked at most every ten minutes. */
let checked = { at: 0, result: null };
export async function check() {
  if (checked.result && Date.now() - checked.at < 600000) return checked.result;
  checked = { at: Date.now(), result: (async () => {
    const one = async (what, list) => { const l = await quiet(list, what); return l?.length ? { count: l.length, first: await probe(l[0].url) } : { count: 0 }; };
    const [songs, desi, bollywood, india] = await Promise.all([one('audius', browse('trending')), one('audius', browse('desi')), one('radio', browse('radio:bollywood')), one('radio', browse('radio:india'))]);
    return { at: new Date().toISOString(), songs, desi, bollywood, india };
  })() };
  return checked.result;
}

const mayLook = windowLimit(300, 60 * 1000);
/** The trusted version of a track the browser asked to add, looked up again from its source. */
export async function track(src, ref) {
  if (config.fakeMusic) return fake.track(src, ref);
  if (!TRACK[src]) return null;
  const who = asking.getStore();
  if (who && !recall(src, String(ref || '')) && !mayLook(who)) throw tooMany();
  return TRACK[src](String(ref || ''));
}

/** Songs to follow this one, for autoplay. `bgOnly` keeps to songs that play with the phone locked. */
export async function similar(item, { bgOnly = false } = {}) {
  if (config.fakeMusic) return fake.similar(item);
  if (item.src === 'youtube' && !bgOnly) {
    const v = await quiet(youtube.similar(item), 'youtube');
    if (v?.length) return v;
  }
  if (item.src === 'audius') return audius.similar(item);
  if (item.src === 'jamendo') return (await jamendo.popular()).filter(t => t.ref !== item.ref);
  const byArtist = item.author ? (await quiet(audius.search(item.author, 20), 'audius') || []).filter(t => songLength(t)) : [];
  return byArtist.length >= 4 ? byArtist : audius.similar(item);
}

/** Songs for a round of Guess the Song. Only sources that allow hidden playback, never YouTube. */
export async function gamePool(category) {
  if (config.fakeMusic) return fake.allSongs();
  const key = clean(category, 60).toLowerCase();
  const shelf = { trending: 'trending', bollywood: 'desi', electronic: 'genre:electronic', 'hip-hop': 'genre:hiphop', 'lo-fi': 'genre:lofi', pop: 'genre:pop', rock: 'genre:rock', party: 'mood:party' }[key];
  const list = shelf ? await browse(shelf) : (await search(category, 'songs')).songs;
  return (list || []).filter(t => t.duration >= 45 && t.duration <= 600);
}

// ---------- reels ----------
export const TOPICS = { mix: 'trending india', funny: 'funny comedy', bollywood: 'bollywood', cricket: 'cricket', dance: 'dance', food: 'street food', animals: 'cute animals', magic: 'satisfying' };
/** { list, more }: short videos by topic, and the name of the next page. */
export async function reels(topic, page = '') {
  if (config.fakeMusic) return { list: await fake.allShorts(topic, page), more: page ? '' : 'two' };
  if (!youtube.enabled()) throw new Error('no key');
  return youtube.shorts(Object.hasOwn(TOPICS, topic) ? TOPICS[topic] : topic, page);
}
/** A link to one reel: { src, ref } or { error }. Instagram has no way to look a reel up, but it lets any site show a public one. */
export function readReel(raw) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(String(raw).trim()) ? String(raw).trim() : `https://${String(raw).trim()}`); } catch { return { error: 'That doesn’t look like a link.' }; }
  const host = url.hostname.replace(/^(www\.|m\.)/, '');
  if (host === 'instagram.com' || host === 'instagr.am') {
    const ref = url.pathname.match(/\/(?:reels?|p|tv)\/([\w-]{5,40})(?:\/|$)/)?.[1];
    return ref && !/^\/share\//.test(url.pathname) ? { src: 'instagram', ref, title: 'A reel from Instagram', author: '', duration: 0 } : { error: 'Open the reel in Instagram, tap Share, then Copy link, and paste that one.' };
  }
  const vid = youtube.videoId(url);
  return vid ? { src: 'youtube', ref: vid, title: '', author: '', duration: 0 } : { error: 'That isn’t a reel from Instagram or a Short from YouTube.' };
}

// ---------- pasted links ----------
const FILE_VIDEO = /\.(mp4|m4v|webm|mov|ogv|m3u8)$/i;
function prettyFileName(name) {
  let base = name;
  try { base = decodeURIComponent(name); } catch { /* keep as is */ }
  base = base.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return base ? base[0].toUpperCase() + base.slice(1) : 'Audio link';
}
// Pages with a player of their own. Only their own page plays them, so the way to watch together is showing the screen.
const PAGES = [[/(^|\.)(vimeo\.com|dailymotion\.com|dai\.ly|facebook\.com|fb\.watch|x\.com|twitter\.com|tiktok\.com|twitch\.tv|reddit\.com|mxplayer\.in|bilibili\.com|ted\.com)$/, 'share'],
  [/(^|\.)(netflix\.com|primevideo\.com|hotstar\.com|jiohotstar\.com|jiocinema\.com|sonyliv\.com|zee5\.com|disneyplus\.com|hulu\.com|max\.com)$/, 'locked']];
/** Reads what a link points at, without fetching it: { track }, { lookup: [src, ref] }, { list }, { find } or { error }, with { page } when
 *  it's another site's player: 'share' (it can be watched together by sharing the screen) or 'locked' (its picture turns black then). */
export function readLink(raw) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(String(raw).trim()) ? String(raw).trim() : `https://${String(raw).trim()}`); } catch { return { error: 'That doesn’t look like a link. Paste a full link, or search by name.' }; }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.') && url.hostname !== 'localhost') return { error: 'That doesn’t look like a link. Paste a full link, or search by name.' };
  const vid = youtube.videoId(url);
  if (vid) return { lookup: ['youtube', vid] };
  const list = youtube.playlistId(url.href);
  if (list) return { list };
  if (vid === null) return { error: 'Couldn’t find a video in that YouTube link.' };
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'audius.co') return { audius: url.href };
  if (/^(open\.spotify\.com|music\.apple\.com|spotify\.link|gaana\.com|jiosaavn\.com|music\.amazon\.\w+)$/.test(host)) return { find: url.href, host };
  const isFile = /\.(mp3|m4a|aac|ogg|opus|wav|flac|mp4|m4v|webm|mov|ogv|m3u8)$/i.test(url.pathname), page = !isFile && PAGES.find(([re]) => re.test(url.hostname))?.[1];
  if (page) return { page, error: page === 'locked' ? 'Films and shows from there are locked by their makers: they can’t play here, and the picture turns black when a screen is shared.' : 'That page plays its videos only itself. Share your screen, and everyone in the room can watch it with you.' };
  // Any other link has to be the audio or video file itself.
  if (url.protocol === 'http:' && url.hostname !== 'localhost') url.protocol = 'https:';
  const file = url.pathname.split('/').filter(Boolean).pop() || url.hostname;
  return { track: { src: 'link', ref: url.href, type: FILE_VIDEO.test(url.pathname) ? 'video' : 'audio', bg: true, title: prettyFileName(file), author: url.hostname, duration: 0, art: '', artBig: '', url: url.href, alt: [], page: '', genre: '' } };
}
export const audiusLink = url => audius.fromLink(url);
export const playlist = listId => youtube.playlist(listId);

/** The song name behind a Spotify link, from Spotify's public oEmbed, so we can look for it here. */
export async function nameFromLink(url) {
  if (!/^https:\/\/open\.spotify\.com\//.test(url)) return '';
  const j = await fetchJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`, { source: 'oembed', timeout: 4000 });
  return clean(j.title, 100);
}
export { httpsUrl };
export { match } from './match.js';

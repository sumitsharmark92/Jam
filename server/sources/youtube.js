// YouTube, through its official API only. Searching and importing playlists need YOUTUBE_API_KEY (free);
// pasting a video link works without one. YouTube videos need the screen on: its rules don't allow
// playing them in the background, so Humtaal never tries to.
import { config } from '../config.js';
import { clean } from '../text.js';
import { asking } from '../visitors.js';
import { cached, fetchJson, remember, recall, tooMany } from './util.js';

export const enabled = () => !!config.youtubeKey;
const BASE = 'https://www.googleapis.com/youtube/v3';
const decode = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const closed = new Map(); // path -> until when. YouTube answered "no more today" (or doesn't like the key): asking on is no use
async function api(path, params) {
  if (Date.now() < closed.get(path)) throw tooMany();
  try { return await fetchJson(`${BASE}${path}?${new URLSearchParams({ ...params, key: config.youtubeKey })}`, { source: 'youtube' }); } catch (e) {
    if (e.status === 403) closed.set(path, Date.now() + 3600000);
    throw e;
  }
}

export function isoToSeconds(iso) {
  const m = String(iso || '').match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
}
export const thumb = (id, q = 'mqdefault') => `https://i.ytimg.com/vi/${id}/${q}.jpg`;
export function toTrack(videoId, { title = '', author = '', duration = 0 } = {}) {
  return {
    src: 'youtube', ref: videoId, type: 'youtube', bg: false, videoId, title: clean(title, 200) || 'YouTube video', author: clean(author, 100),
    duration: Math.max(0, Math.min(86400, Number(duration) || 0)), art: thumb(videoId), artBig: thumb(videoId, 'hqdefault'),
    url: `https://www.youtube.com/watch?v=${videoId}`, alt: [], page: `https://www.youtube.com/watch?v=${videoId}`,
  };
}
async function details(ids) {
  if (!ids.length) return [];
  const d = await api('/videos', { part: 'contentDetails,snippet,status', id: ids.join(',') });
  return (d.items || []).filter(i => i.status?.embeddable !== false)
    .map(i => toTrack(i.id, { title: decode(i.snippet?.title), author: decode(i.snippet?.channelTitle), duration: isoToSeconds(i.contentDetails?.duration) }));
}

// YouTube allows a whole site only about 100 searches a day, starting at midnight in California. So answers are kept for a
// week, nobody gets more than a quarter of them, and `share` says how far into the day's searches a question may go.
const inCalifornia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' });
const today = { name: '', all: 0, by: new Map() };
function spend(share) {
  const name = inCalifornia.format(), who = asking.getStore() || '', most = config.youtubeSearches;
  if (today.name !== name) Object.assign(today, { name, all: 0, by: new Map() });
  const mine = today.by.get(who) || 0;
  if (today.all >= most * share || mine >= most / 4) throw tooMany();
  today.all++; today.by.set(who, mine + 1);
}
export const search = (q, limit = 14, share = 1) => (enabled() ? cached(`yt:s:${q.toLowerCase().replace(/\s+/g, ' ').trim()}`, 7 * 24 * 3600000, async () => {
  spend(share);
  const s = await api('/search', { part: 'id', type: 'video', videoEmbeddable: 'true', maxResults: '20', q });
  return remember(await details((s.items || []).map(i => i.id?.videoId).filter(Boolean)));
}).then(l => l.slice(0, limit)) : Promise.resolve([]));

/** Short videos about something, for watching together. One question brings up to 50 of them, and is kept for half a day. */
export const shorts = (q, page = '') => cached(`yt:r:${q.toLowerCase()}|${page}`, 12 * 3600000, async () => {
  spend(0.9);
  const s = await api('/search', { part: 'id', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', videoDuration: 'short', safeSearch: 'strict', regionCode: 'IN', maxResults: '50', q: `${q} #shorts`, ...(page ? { pageToken: page } : {}) });
  const list = await details((s.items || []).map(i => i.id?.videoId).filter(Boolean));
  return { list: remember(list.filter(t => t.duration >= 4 && t.duration <= 181)), more: s.nextPageToken || '' };
});

/** Title and channel for one video. Uses oEmbed, which needs no key. */
export async function track(ref) {
  if (!/^[\w-]{11}$/.test(ref)) return null;
  const hit = recall('youtube', ref);
  if (hit && hit.title !== 'YouTube video') return hit;
  let t = null;
  try {
    if (enabled()) [t] = await details([ref]);
    if (!t) {
      const j = await fetchJson(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ref}`)}`, { source: 'youtube', timeout: 4000 });
      t = toTrack(ref, { title: j.title, author: j.author_name });
    }
  } catch { /* the title is cosmetic; the player still works */ }
  t = t || toTrack(ref);
  remember([t]);
  return t;
}

// ---------- links ----------
const isYouTube = host => /^(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(host.replace(/^(www\.|m\.|music\.)/, ''));
export function videoId(url) {
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '');
  if (!isYouTube(url.hostname)) return undefined; // not a YouTube link
  let id = null;
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
  else if (url.searchParams.get('v')) id = url.searchParams.get('v');
  else id = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/)?.[1];
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}
export function playlistId(raw) {
  try {
    const u = new URL(String(raw).trim());
    const id = isYouTube(u.hostname) && u.searchParams.get('list');
    return id && /^[\w-]{10,64}$/.test(id) ? id : null;
  } catch { return null; }
}
export async function playlist(listId, limit = 50) {
  const p = await api('/playlistItems', { part: 'contentDetails', maxResults: String(Math.min(50, limit)), playlistId: listId });
  return remember(await details((p.items || []).map(i => i.contentDetails?.videoId).filter(Boolean)));
}

const NOT_A_SONG = /jukebox|non ?-?stop|playlist|compilation|full album|back to back|\b\d+ ?hours?\b/i;
export async function similar(item) {
  if (!enabled()) return [];
  const title = String(item.title || '').replace(/\(.*?\)|\[.*?\]/g, ' ').split(/[|]/)[0].trim();
  const seed = item.author && !/vevo|topic|records|music|series|official/i.test(item.author) ? item.author : title;
  return (await search(`${seed} songs`, 20, 0.5)).filter(t => t.duration >= 90 && t.duration <= 600 && !NOT_A_SONG.test(t.title));
}

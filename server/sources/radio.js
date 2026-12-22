// Live radio from Radio Browser, a free community list of stations (public-domain data, no key).
// Everyone in the room hears the same live station, and it keeps playing with the phone locked.
// https://api.radio-browser.info
import { config } from '../config.js';
import { clean, httpsUrl } from '../text.js';
import { cached, fetchJson, remember, recall } from './util.js';

const CODECS = new Set(['MP3', 'AAC', 'AAC+', 'OGG', 'OPUS']);
// Logos of hosting companies, shared by thousands of stations. Without one, the station gets its own coloured cover.
const NO_LOGO = /zeno\.fm\/static|\.html?$|\/favicon\.ico$|default|placeholder|no-?image/i;
const TALK = /\b(news|talk|sports?|weather|scanner|religio\w*|christian|gospel|quran|islam\w*|bhakti|devotional)\b/i;

async function get(path, params = {}) {
  const qs = new URLSearchParams(params);
  let last;
  for (const host of config.radioHosts) {
    try { return await fetchJson(`${host}/json${path}?${qs}`, { source: 'radio', timeout: 5000 }); } catch (e) { last = e; }
  }
  throw last;
}

function toStation(s) {
  // Browsers block http audio on an https page, and only Safari plays HLS, so those are left out.
  const url = httpsUrl(s.url_resolved || s.url);
  if (!url || Number(s.hls) === 1 || s.lastcheckok === 0 || !CODECS.has(String(s.codec).toUpperCase())) return null;
  if (!/^[\w-]{20,40}$/.test(s.stationuuid || '')) return null;
  const title = clean(s.name, 80);
  if (!title) return null;
  const tags = String(s.tags || '').split(',').map(t => clean(t, 24)).filter(Boolean);
  const language = clean(String(s.language || '').split(',')[0], 24);
  const logo = NO_LOGO.test(s.favicon || '') ? '' : httpsUrl(s.favicon);
  const place = clean(s.countrycode === 'IN' && s.state ? s.state : s.country, 40);
  return {
    src: 'radio', ref: s.stationuuid, type: 'audio', bg: true, live: true, duration: 0, title,
    author: [language && language[0].toUpperCase() + language.slice(1), place].filter(Boolean).join(', ') || 'Live radio',
    art: logo, artBig: logo, url, alt: [], page: httpsUrl(s.homepage),
    genre: tags[0] || '', tags, country: clean(s.countrycode, 2), bitrate: Number(s.bitrate) || 0,
  };
}
function toStations(list, { music = true } = {}) {
  const seen = new Set();
  return remember((Array.isArray(list) ? list : []).map(toStation).filter(s => {
    if (!s || (music && (TALK.test(s.title) || s.tags.some(t => TALK.test(t))))) return false;
    const k = s.title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (seen.has(k) || seen.has(s.url)) return false;
    seen.add(k); seen.add(s.url);
    return true;
  }));
}
const COMMON = { hidebroken: 'true', is_https: 'true', order: 'clickcount', reverse: 'true' };
const query = (key, params, opts) => cached(`radio:${key}`, 30 * 60000, async () => toStations(await get('/stations/search', { ...COMMON, limit: 80, ...params }), opts));

export const search = (q, limit = 8) => query(`s:${q.toLowerCase()}`, { name: q, limit: 40 }, { music: false }).then(l => l.slice(0, limit));
export const byLanguage = lang => query(`l:${lang}`, { language: lang });
export const byTag = (tag, countrycode = '') => query(`t:${tag}:${countrycode}`, { tag, ...(countrycode ? { countrycode } : {}) });
export const byCountry = code => query(`c:${code}`, { countrycode: code });

export async function track(ref) {
  if (!/^[\w-]{20,40}$/.test(ref)) return null;
  const hit = recall('radio', ref);
  if (hit) return hit;
  const list = await get(`/stations/byuuid/${ref}`);
  return toStations(list, { music: false })[0] || null;
}

/** Radio Browser asks apps to report when a station is played, so its popularity list stays useful. */
export function reportPlay(ref) {
  if (config.fakeMusic) return;
  get(`/url/${ref}`).catch(() => {});
}

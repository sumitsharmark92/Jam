// Jamendo (optional): Creative Commons music, full songs that play with the phone locked.
// Free for non-commercial apps with a client id from https://devportal.jamendo.com (JAMENDO_CLIENT_ID).
import { config } from '../config.js';
import { clean, httpsUrl } from '../text.js';
import { cached, fetchJson, remember, recall } from './util.js';

export const enabled = () => !!config.jamendoId;
const get = params => fetchJson(`https://api.jamendo.com/v3.0/tracks/?${new URLSearchParams({ client_id: config.jamendoId, format: 'json', audioformat: 'mp32', imagesize: '400', ...params })}`, { source: 'jamendo' });
function toTrack(t) {
  const url = httpsUrl(t?.audio);
  if (!url || !/^\d{1,12}$/.test(String(t.id))) return null;
  return {
    src: 'jamendo', ref: String(t.id), type: 'audio', bg: true, title: clean(t.name, 200), author: clean(t.artist_name, 100),
    duration: Number(t.duration) || 0, art: httpsUrl(t.image || t.album_image), artBig: httpsUrl(t.image || t.album_image),
    url, alt: [], page: httpsUrl(t.shareurl), license: httpsUrl(String(t.license_ccurl || '').replace(/^http:/, 'https:')), genre: '',
  };
}
const toTracks = j => remember((j.results || []).map(toTrack).filter(Boolean));
export const search = (q, limit = 8) => (enabled() ? cached(`jamendo:s:${q.toLowerCase()}`, 30 * 60000, async () => toTracks(await get({ search: q, limit: '20', order: 'relevance' }))).then(l => l.slice(0, limit)) : Promise.resolve([]));
export const popular = () => (enabled() ? cached('jamendo:popular', 3600000, async () => toTracks(await get({ limit: '40', order: 'popularity_week' }))) : Promise.resolve([]));
export async function track(ref) {
  if (!enabled() || !/^\d{1,12}$/.test(ref)) return null;
  return recall('jamendo', ref) || toTracks(await get({ id: ref }))[0] || null;
}

// Reads playlists somebody brings along. No page needed, so tests read the same way the app does.
//   Spotify's "Download your data": Playlist1.json, Playlist2.json… and YourLibrary.json (the liked songs)
//   lists from export tools: .csv, .tsv, .m3u, .m3u8
//   plain text, one song per line: "Tum Hi Ho - Arijit Singh"
// Every reader gives playlists: [{ name, songs: [{ title, artist, duration? }] }], in the order they were in.
import { spotifyId } from '../../utils/spotify.js';
const tidy = (s, n = 200) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b\u200e\u200f\u2028-\u202e\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const song = (title, artist, duration = 0, uri = '') => { const t = tidy(title), sp = spotifyId(uri); return t ? { title: t, artist: tidy(artist, 100), ...(duration > 0 ? { duration: Math.round(duration) } : {}), ...(sp ? { sp } : {}) } : null; };
const named = file => tidy(String(file || '').split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,4}$/i, '').replace(/_+/g, ' '), 60) || 'My playlist';

/** Spotify writes a song from your computer as spotify:local:Artist:Album:Title:Seconds. */
function local(uri) {
  const [, , artist, , title, s] = String(uri || '').split(':');
  const read = x => { try { return decodeURIComponent(String(x || '').replace(/\+/g, ' ')); } catch { return x; } };
  return song(read(title), read(artist), Number(s) || 0);
}
const fromSpotify = i => {
  const t = i?.track;
  if (t) return song(t.trackName ?? t.name ?? t.track, t.artistName ?? t.artist ?? t.artists?.map?.(a => a.name).join(', '), (t.duration_ms || t.durationMs || 0) / 1000, t.trackUri ?? t.uri);
  return i?.localTrack ? local(i.localTrack.uri ?? i.localTrack) : null; // podcasts and audiobooks have no place in a room of songs
};
function readJson(text, file) {
  let j;
  try { j = JSON.parse(text); } catch { return []; }
  const out = [];
  for (const p of Array.isArray(j?.playlists) ? j.playlists : []) out.push({ name: tidy(p?.name, 60) || 'Playlist', songs: (Array.isArray(p?.items) ? p.items : Array.isArray(p?.tracks) ? p.tracks.map(track => ({ track })) : []).map(fromSpotify).filter(Boolean) });
  if (Array.isArray(j?.tracks)) out.push({ name: 'Liked on Spotify', liked: true, songs: j.tracks.map(t => song(t?.track ?? t?.trackName ?? t?.name, t?.artist ?? t?.artistName, 0, t?.uri ?? t?.trackUri)).filter(Boolean) });
  else if (Array.isArray(j) || Array.isArray(j?.items)) out.push({ name: named(file), songs: (Array.isArray(j) ? j : j.items).map(i => (i?.track ? fromSpotify(i) : song(i?.title ?? i?.name ?? i?.trackName, i?.artist ?? i?.artistName ?? i?.author))).filter(Boolean) });
  return out;
}

/** Rows and cells of a table, with quotes the way spreadsheets write them. */
export function table(text) {
  const first = text.split(/\r?\n/, 1)[0], count = c => first.split(c).length, by = [',', ';', '\t'].reduce((a, b) => (count(b) > count(a) ? b : a));
  const rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === by) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  return rows.filter(r => r.some(x => x.trim()));
}
function readTable(text, file) {
  const [head = [], ...rows] = table(text), col = (...is) => head.findIndex(h => is.some(re => re.test(h.trim())));
  const title = col(/^(track|song|title)( ?name| ?title)?$/i, /^name$/i), artist = col(/^(album )?artist( ?name)?(\(s\)|s)?( ?name(\(s\)|s)?)?$/i, /^(singer|performer|channel)s?$/i), list = col(/^playlist( ?name)?$/i), ms = col(/duration.*ms/i);
  if (title < 0) return null;
  const lists = new Map();
  for (const r of rows) {
    const s = song(r[title], (r[artist] || '').replace(/[;,]\s*/g, ', '), ms >= 0 ? Number(r[ms]) / 1000 : 0), name = (list >= 0 && tidy(r[list], 60)) || named(file);
    if (s) lists.set(name, [...(lists.get(name) || []), s]);
  }
  return [...lists].map(([name, songs]) => ({ name, songs }));
}

/** "3. Tum Hi Ho – Arijit Singh  4:22" and its relatives. Which side is the title can't be known: most lists say it first. */
export function readLine(line, titleFirst = true) {
  const s = tidy(line).replace(/^\s*(?:\d{1,4}\s*[.):\]-]\s*|[-•*·]\s+)/, '').replace(/\s*[([]?\d{1,2}:\d{2}(?::\d{2})?[)\]]?\s*$/, '');
  if (!s || /^https?:\/\//i.test(s) || /^#/.test(s)) return null;
  const by = s.match(/^(.{1,150}?)\s+by\s+(.{1,100})$/i);
  if (by) return song(by[1], by[2]);
  const at = s.split(/\s+[-–—|]\s+|\t+/).filter(Boolean);
  if (at.length < 2) return song(s, '');
  return titleFirst ? song(at.slice(0, -1).join(' - '), at.at(-1)) : song(at.slice(1).join(' - '), at[0]);
}
function readM3u(text, file) {
  const songs = [...text.matchAll(/^#EXTINF:\s*(-?\d+)[^,\n]*,(.+)$/gm)].map(([, s, what]) => { const x = readLine(what, false); return x && Number(s) > 0 ? { ...x, duration: Number(s) } : x; }).filter(Boolean);
  return [{ name: tidy(text.match(/^#PLAYLIST:(.+)$/m)?.[1], 60) || named(file), songs }];
}
/** Text, one song per line. If one name stands first on most lines, the artist comes first there. */
export function readText(text, name = 'My playlist') {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.trim()), pairs = lines.map(l => tidy(l).replace(/^\d+[.)]\s*/, '').split(/\s+[-–—]\s+/)).filter(p => p.length === 2);
  const repeats = at => pairs.length - new Set(pairs.map(p => p[at].toLowerCase())).size;
  return [{ name, songs: lines.map(l => readLine(l, repeats(0) <= repeats(1))).filter(Boolean) }];
}

/** One file by its name and what's in it. */
export function readList(text, file = '') {
  const t = String(text || '').replace(/^\ufeff/, '');
  const lists = /^\s*[{[]/.test(t) ? readJson(t, file) : /^\s*#EXTM3U/.test(t) || /\.m3u8?$/i.test(file) ? readM3u(t, file) : (/\.(csv|tsv)$/i.test(file) || /^[^\n]*(track|song|title|artist)[^\n]*[,;\t]/i.test(t)) && readTable(t, file) || readText(t, named(file || 'My playlist'));
  return lists.filter(l => l.songs.length);
}
/** Which files of Spotify's download hold playlists and liked songs. Not the big ones with everything you ever played. */
export const holdsLists = name => /(^|\/)(playlist\d*|yourlibrary)\.json$/i.test(name);

/** Songs that can be looked up later. Their ref is what they're called, so the same song in two playlists is one song. */
export function toFind({ title, artist, duration = 0, sp = '' }) {
  return { src: 'find', ref: `${title}~${artist}`.toLowerCase().slice(0, 240), title, author: artist, duration, art: '', ...(sp ? { sp } : {}) };
}

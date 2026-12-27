// Your own playlists straight from Spotify: they sign in there, say yes, and come back to /spotify with a code. The code and
// a secret this browser made up (PKCE) give a pass that can only read playlists. It's used once and forgotten; nothing about
// it goes through our servers. Spotify lets an app like this one do it only for people its owner has put on a list.
import { S } from '../../core/state.js';
import { spotifyId } from '../../utils/spotify.js';
import { store } from '../../utils/storage.js';

const KEY = 'jam:spotify', ASKED = 15 * 60000, MOST_LISTS = 200, MOST_SONGS = 1000;
const back = () => `${location.origin}/spotify`;
const code64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = n => code64(crypto.getRandomValues(new Uint8Array(n)));

/** Where to send them, with everything Spotify wants to know. */
export async function spotifyLink() {
  const verifier = random(48), state = random(12);
  store.set(KEY, JSON.stringify({ verifier, state, room: S.roomCode || '', at: Date.now() }));
  const challenge = code64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  return `https://accounts.spotify.com/authorize?${new URLSearchParams({ client_id: S.config.spotify, response_type: 'code', redirect_uri: back(), state, scope: 'playlist-read-private playlist-read-collaborative user-library-read', code_challenge_method: 'S256', code_challenge: challenge })}`;
}

/** Back from Spotify? Takes the answer out of the address right away. Null when this is an ordinary visit. */
export function returned() {
  if (location.pathname !== '/spotify') return null;
  const q = new URLSearchParams(location.search), was = store.json(KEY, null), room = /^[A-Z0-9]{6}$/.test(was?.room || '') ? was.room : '';
  store.del(KEY);
  history.replaceState(history.state, '', room ? `/?room=${room}` : '/');
  if (q.get('error')) return { error: q.get('error') === 'access_denied' ? '' : 'Spotify couldn’t sign you in. Try again.' };
  if (!q.get('code')) return null;
  if (!was || was.state !== q.get('state') || Date.now() - was.at > ASKED) return { error: 'That took too long, or it began in another browser. Connect to Spotify again.' };
  return { code: q.get('code'), verifier: was.verifier };
}

const NOT_ON_LIST = 'Spotify allows this only for people on OneMeet’s Spotify list. The file from “Download your data” works for everybody:';
async function read(url, pass) {
  for (let n = 0; ; n++) {
    const r = await fetch(url, { headers: { authorization: `Bearer ${pass}` } }), secs = Number(r.headers.get('retry-after')) || 2;
    if (r.ok) return r.json();
    if (r.status === 429 && n < 3 && secs <= 20) { await new Promise(done => setTimeout(done, secs * 1000)); continue; }
    throw Object.assign(new Error(r.status === 429 ? 'Spotify is busy right now. Try again in a few minutes.' : 'Spotify didn’t answer. Try again.'), { status: r.status });
  }
}
/** Everything in a list that comes in pages of 50. */
async function all(url, pass, most) {
  const out = [];
  for (let at = 0; at < most; at += 50) {
    const page = await read(`${url}${url.includes('?') ? '&' : '?'}limit=50&offset=${at}`, pass);
    out.push(...(page.items || []));
    if (!page.next || !page.items?.length) break;
  }
  return out.slice(0, most);
}
const songs = items => items.map(i => i?.item || i?.track).filter(t => t?.name && (t.type || 'track') === 'track').map(t => ({ title: t.name, artist: (t.artists || []).map(a => a.name).join(', '), duration: Math.round((t.duration_ms || 0) / 1000), sp: spotifyId(t.uri) || spotifyId(t.external_urls?.spotify) }));

/** Reads their playlists and liked songs. `tell` hears how far it is. Lists Spotify doesn't open are counted, not hidden. */
export async function readSpotify({ code, verifier }, tell) {
  const API = 'https://api.spotify.com/v1';
  const got = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: back(), client_id: S.config.spotify, code_verifier: verifier }) });
  if (!got.ok) throw new Error('Spotify didn’t let us in. Connect again.');
  const { access_token: pass } = await got.json(), lists = [];
  let closed = 0, mine;
  try { mine = await all(`${API}/me/playlists`, pass, MOST_LISTS); } catch (e) { throw e.status === 403 ? Object.assign(new Error(NOT_ON_LIST), { guest: true }) : e; }
  try { const liked = songs(await all(`${API}/me/tracks`, pass, MOST_SONGS)); if (liked.length) lists.push({ name: 'Liked on Spotify', liked: true, songs: liked }); } catch (e) { if (e.status !== 403) throw e; }
  for (const [i, p] of mine.filter(Boolean).entries()) {
    tell(`Reading playlist ${i + 1} of ${mine.length}…`);
    try { const s = songs(await all(`${API}/playlists/${encodeURIComponent(p.id)}/items`, pass, MOST_SONGS)); if (s.length) lists.push({ name: String(p.name || 'Playlist').slice(0, 60), sp: spotifyId(p.uri, 'playlist') || spotifyId(p.external_urls?.spotify, 'playlist'), songs: s }); }
    catch (e) { if (![403, 404].includes(e.status)) throw e; closed++; }
  }
  return { lists, closed };
}

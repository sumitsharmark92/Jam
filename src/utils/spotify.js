// The way into Spotify's own app. OneMeet never plays Spotify's music itself: Spotify doesn't allow that, least of all to
// several people at once. In its own app it plays in full, also with the phone locked, for the person who opened it.
const ID = /^[A-Za-z0-9]{22}$/, HOME = 'https://open.spotify.com';
/** The id in "spotify:track:…" or a link, or ''. */
export const spotifyId = (uri, kind = 'track') => { const m = String(uri || '').match(new RegExp(`${kind}[:/]([A-Za-z0-9]{22})(?![A-Za-z0-9])`)); return m ? m[1] : ''; };
export const songInSpotify = t => (ID.test(t?.sp || '') ? `${HOME}/track/${t.sp}` : `${HOME}/search/${encodeURIComponent(`${t?.title || ''} ${String(t?.author || '').split(',')[0]}`.trim())}`);
/** A playlist, or the person's own playlists when nobody told us where exactly it is. */
export const listInSpotify = p => (ID.test(p?.sp || '') ? `${HOME}/playlist/${p.sp}` : `${HOME}/collection/playlists`);
export const openSpotify = url => window.open(url, '_blank', 'noopener');

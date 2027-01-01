// HTTP routes shared by the Vercel Functions (api/*.js) and the always-on server (jamroom-server.js). What every request goes
// through before it gets to one of these is in door.js.
import { readFile } from 'node:fs/promises';
import { config, iceServers } from './config.js';
import * as store from './store.js';
import * as sources from './sources/index.js';
import { roomPreview } from './jam.js';
import { net } from './rooms/model.js';
import { calendarFile, cleanZone } from './rooms/plan.js';
import { googleClientId, readSession, same } from './auth.js';
import { builtPage, card, leadOn, write } from './invite.js';
import { TAPS_AGAIN } from '../shared/door.js';
import { songOf } from '../shared/invite.js';
import { accountsOn } from './accounts.js';
import { savingState } from './saving.js';
import { carefully } from './breaker.js';
import { anything, list, maybe, number, object, oneOf, orNothing, text } from './check.js';
import { json, no, readBody, route, send } from './door.js';
import { sharedLimit } from './limits.js';
import { origin, whoAsks } from './visitors.js';
import { log, metricsText, count } from './log.js';
import { clean } from './text.js';

// The same list is in vercel.json. tests/unit/server.test.mjs fails when they differ.
export const securityHeaders = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com https://s.ytimg.com",
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com https://www.instagram.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' https: blob: data:",
    "connect-src 'self' wss: https:",
    "style-src 'self' 'unsafe-inline'", // (for old browsers; the others go by the next two)
    "style-src-elem 'self'",
    "style-src-attr 'unsafe-inline'",
    "font-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; '),
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Permissions-Policy': 'autoplay=(self "https://www.youtube.com"), encrypted-media=(self "https://www.youtube.com"), fullscreen=(self "https://www.youtube.com"), picture-in-picture=(self "https://www.youtube.com"), screen-wake-lock=(self), display-capture=(self), camera=(self), microphone=(self), geolocation=(), payment=()',
};

/** What / shows. Somebody new gets the homepage (src/welcome). The app is there for an address that says something to it: a room, the
 *  installed app, a song somebody shared from another app, a letter about an account. So it is for browsers that want a tap on each
 *  page (shared/door.js). (The same lists are in vercel.json.) And so it is where people need an account: a page that asks for nothing
 *  but a name is no use there. */
export const APP_WORDS = ['room', 'app', 'source', 'title', 'text', 'url', 'account'];
export const pageFor = (query, agent = '') => (accountsOn || APP_WORDS.some(w => w in query) || TAPS_AGAIN.test(agent) ? 'jam' : 'welcome');

/** Lets the website call this server when it lives at another address (SITE_URL). Returns true when the request is done. */
export function crossSite(req, res) {
  if (config.siteOrigins.length) res.setHeader('Vary', 'Origin');
  const { origin } = req.headers;
  if (!origin || !config.siteOrigins.includes(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  if (req.method !== 'OPTIONS') return false;
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.statusCode = 204;
  res.end();
  return true;
}

export const configHandler = route('config', {}, ({ res }) => {
  json(res, 200, {
    version: config.version, iceServers: iceServers(), turn: config.turnUrls.length > 0, googleClientId: googleClientId || null, analytics: config.analytics,
    sources: sources.status(), sync: store.enabled && !!googleClientId, androidApp: config.androidApp || null, spotify: config.spotifyId || null,
    accounts: accountsOn ? { url: config.supabaseUrl, key: config.supabaseKey } : null, // both are meant to be public
    desk: config.deskUrl && config.deskKey ? { url: config.deskUrl, key: config.deskKey } : null, // for letters to the owner, and for old accounts
  });
});

const flag = maybe(oneOf(['0', '1']));
const maySearch = sharedLimit('search', 90, 60 * 1000);
// What YouTube found stays with the website's own network for a day, and up to a month while it asks again: its searches are few.
const LONG = 'public, s-maxage=86400, stale-while-revalidate=2592000';
/** /api/search?q=…&kind=all|songs|radio|videos. With videos=0, everything but YouTube; typed=1 while somebody is still typing. */
export const searchHandler = route('search', {
  fields: object({ q: maybe(text(500)), kind: maybe(oneOf(['all', 'songs', 'radio', 'videos'])), videos: flag, typed: flag }),
  limit: maySearch, tooFast: 'You’re searching very fast. Wait a few seconds and try again.',
}, async ({ res, q: { q, kind, videos, typed } }) => {
  const words = clean(q, 100);
  if (!words) throw no(400, 'Type something to search for.');
  const r = await sources.search(words, kind || 'all', { videos: videos !== '0', typed: typed === '1' });
  if (r.down.length === 3) throw no(502, 'Search isn’t available right now. Try again in a minute, or paste a link.');
  json(res, 200, { ok: true, ...r, youtube: sources.status().youtube }, r.down.length ? 'no-store' : kind === 'videos' && r.videos.length ? LONG : 'public, s-maxage=600, stale-while-revalidate=3600');
});
const mayMatch = sharedLimit('match', 120, 60 * 1000); // (apart from searches: a long list is looked up row by row)
/** /api/match?title=…&artist=…: one particular song, for a list somebody brought along. { track }, or { track: null, why }.
 *  With more=1: { candidates }, what else it could be. */
export const matchHandler = route('match', { fields: object({ title: maybe(text(500)), artist: maybe(text(500)), more: flag }), limit: mayMatch }, async ({ res, q }) => {
  const asked = { title: clean(q.title, 160), artist: clean(q.artist, 100) };
  if (!asked.title) throw no(400, 'Which song?');
  if (q.more === '1') {
    const list = await sources.candidates(asked);
    return json(res, 200, { ok: true, candidates: list || [], ...(list ? {} : { why: 'later' }) }, list?.length ? LONG : 'no-store');
  }
  const r = await sources.match(asked);
  json(res, 200, { ok: true, ...r }, r.track ? LONG : r.why === 'none' ? 'public, s-maxage=86400' : 'no-store');
});
/** /api/browse?shelf=trending | desi | genre:lofi | mood:party | radio:hindi */
export const browseHandler = route('browse', { fields: object({ shelf: maybe(text(40)) }), limit: maySearch }, async ({ res, q }) => {
  const shelf = clean(q.shelf, 40);
  let items;
  try { items = await sources.browse(shelf); } catch (e) {
    log.warn('shelf_failed', { shelf, message: e.message });
    throw no(502, 'Couldn’t load music right now. Try again in a minute.');
  }
  if (!items) throw no(404, 'No such shelf.');
  json(res, 200, { ok: true, items }, items.length ? 'public, s-maxage=900, stale-while-revalidate=86400, stale-if-error=604800' : 'no-store');
});

// ---------- library sync for signed-in people ----------
const inSpotify = id => typeof id === 'string' && /^[A-Za-z0-9]{22}$/.test(id);
const slim = t => (t && typeof t === 'object' && typeof t.ref === 'string' && ['audius', 'radio', 'youtube', 'jamendo', 'link', 'find'].includes(t.src) ? {
  src: t.src, ref: clean(t.ref, 1000), title: clean(t.title, 200), author: clean(t.author, 100), duration: Math.max(0, Number(t.duration) || 0),
  art: /^https:\/\//.test(t.art || '') ? String(t.art).slice(0, 600) : '', live: !!t.live, at: Number(t.at) || 0, ...(t.was ? { was: clean(t.was, 260) } : {}),
  ...(Array.isArray(t.plays) ? { plays: [clean(t.plays[0], 200), clean(t.plays[1], 100)] } : {}), ...(t.picked ? { picked: 1 } : {}), ...(inSpotify(t.sp) ? { sp: t.sp } : {}),
} : null);
/** A song known only by its name travels as [title, artist, seconds, where it is in Spotify, the day there was no match]. */
const byName = t => {
  if (!Array.isArray(t) || typeof t[0] !== 'string' || !t[0]) return null;
  const long = Math.max(0, Math.round(Number(t[2]) || 0)), sp = inSpotify(t[3]) ? t[3] : '', none = Math.max(0, Math.round(Number(t[4]) || 0));
  return [clean(t[0], 200), clean(t[1], 100), ...(long || sp || none ? [long] : []), ...(sp || none ? [sp] : []), ...(none ? [none] : [])];
};
const songs = (list, max) => (Array.isArray(list) ? list : []).slice(0, max).map(t => byName(t) || slim(t)).filter(Boolean);
export function cleanLibrary(b) {
  return {
    liked: songs(b.liked, 1000), history: songs(b.history, 200), at: Number(b.at) || Date.now(),
    playlists: (Array.isArray(b.playlists) ? b.playlists : []).slice(0, 200).map(p => ({ id: clean(p?.id, 24), name: clean(p?.name, 60) || 'Playlist', at: Number(p?.at) || 0, ...(p?.from ? { from: clean(p.from, 20) } : {}), ...(inSpotify(p?.sp) ? { sp: p.sp } : {}), items: songs(p?.items, 2000) })).filter(p => p.id),
  };
}
const LIBRARY = object({ liked: maybe(list(anything, 1000)), history: maybe(list(anything, 200)), playlists: maybe(list(anything, 200)), at: orNothing(number) }); // (what's in them is looked at by cleanLibrary)
const mayKeepLibrary = sharedLimit('library', 60, 60 * 1000);
export const libraryHandler = route('library', { methods: ['GET', 'PUT', 'DELETE'], limit: mayKeepLibrary }, async ({ req, res }) => {
  const me = readSession(String(req.headers.authorization || '').replace(/^Bearer /, ''));
  if (!me) throw no(401, 'Sign in to sync your library.');
  if (!store.enabled) throw no(501, 'Library sync isn’t set up on this server.');
  if (!(await mayKeepLibrary(`person ${me.sub}`))) throw no(429);
  if (req.method === 'PUT') await store.setLibrary(me.sub, cleanLibrary(await readBody(req, LIBRARY, 900000)));
  else if (req.method === 'DELETE') await store.deleteLibrary(me.sub);
  else return json(res, 200, { ok: true, library: await store.getLibrary(me.sub) });
  json(res, 200, { ok: true });
});

// ---------- invites ----------
const mayPeek = sharedLimit('peek', 240, 60 * 1000);
const PARTY = { t: orNothing(text(10)), n: orNothing(text(160)), o: orNothing(text(160)), h: orNothing(text(160)), z: orNothing(text(160)), s: orNothing(text(160)) };
/** The party in an invite link (see server/rooms/plan.js), as text. Only the live server can tell whether it's genuine. */
const partyIn = q => (/^[0-9a-z]{6,10}$/.test(q.t || '') ? Object.fromEntries(Object.keys(PARTY).map(k => [k, q[k] || ''])) : null);
/** /api/room/CODE: what an invitation says about a room, and no more. The website asks this to write it. */
export const roomHandler = route('room', { fields: object(PARTY), limit: mayPeek }, async ({ res, q, param }) => {
  const code = String(param || '').toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) throw no(400, 'That isn’t a room code.');
  const room = await roomPreview(code, partyIn(q)).catch(() => null);
  json(res, 200, { ok: true, room: room ? { name: room.name, description: room.description, host: room.host, now: room.now, people: room.people, play: room.play, ...(room.plan ? { plan: { at: room.plan.at, tz: room.plan.tz, started: room.plan.started } } : {}) } : null });
});
/** The room behind a code: from this server, or from the live server when that's somewhere else (it may be asleep: don't wait long).
 *  Null when it isn't there, or can't be asked right now: an invite works without a preview. */
async function lookAt(code, party, ms = 2500) {
  if (code.length !== 6 || !(await mayPeek(whoAsks()))) return null;
  try {
    if (!config.liveUrl) return await roomPreview(code, party);
    return await carefully('live', async () => {
      const r = await fetch(`${config.liveUrl}/api/room/${code}${party ? `?${new URLSearchParams(party)}` : ''}`, { redirect: 'error', signal: AbortSignal.timeout(ms) });
      if (r.status >= 500) throw new Error(`the live server answered ${r.status}`);
      return r.ok ? (await r.json()).room : null;
    });
  } catch { return null; }
}
/** The address people see this site at. A proxy in front may name it, but only one we know: anybody can send that header. */
function siteOf(req) {
  const named = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim(), known = config.siteOrigins.find(o => o.endsWith(`//${named}`));
  if (named && known) return { host: named, origin: known };
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim(), host = String(req.headers.host || 'localhost').replace(/[^\w.:-]/g, '');
  return { host, origin: `${proto === 'http' ? 'http' : 'https'}://${host}` };
}
const codeOf = (q, param) => String(param || q.code || '').toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 6);
const longDate = (at, tz) => new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: tz || 'UTC', timeZoneName: 'short' }).format(at);

/** /calendar?code=…: the party as a calendar file, with a reminder ten minutes before. */
export const calendarHandler = route('calendar', { fields: object({ code: orNothing(text(20)), ...PARTY }) }, async ({ req, res, q }) => {
  const code = codeOf(q), party = partyIn(q), { origin, host } = siteOf(req);
  if (code.length !== 6 || !party) throw no(400, 'That isn’t a link to a party.');
  const room = await lookAt(code, party);
  const file = calendarFile({ code, name: room?.name || 'OneMeet party', at: room?.plan?.at || parseInt(party.t, 36), link: `${origin}/r/${code}?${new URLSearchParams(party)}`, site: host });
  send(res, 200, 'text/calendar; charset=utf-8', file, { 'Content-Disposition': 'inline; filename="onemeet-party.ics"' });
});
const HTML = 'text/html; charset=utf-8';
/** /r/CODE: the app with this invitation already in it, and a card for WhatsApp, Instagram and others (see invite.js). */
export const inviteHandler = route('invite', { fields: object({ code: orNothing(text(20)), loud: orNothing(oneOf(['1'])), guest: orNothing(oneOf(['1'])), song: orNothing(text(80)), ...PARTY }) }, async ({ req, res, q, param }) => {
  const code = codeOf(q, param), party = partyIn(q), { origin } = siteOf(req);
  const room = await lookAt(code, party, req.headers['sec-fetch-mode'] === 'navigate' ? 1200 : 2500); // a person sees nothing until this answers; WhatsApp's preview can wait
  // The live server may be asleep. Then the time is taken from the link, but not its names: those could be anyone's words.
  const at = room ? room.plan?.at : party && parseInt(party.t, 36), soon = at > Date.now() && !room?.plan?.started;
  const when = soon ? longDate(at, cleanZone(room?.plan?.tz || party?.z)) : '';
  const title = soon ? `${room ? `${room.name}: ` : 'You’re invited: '}${when}` : room ? `Join “${room.name}” on OneMeet` : 'You’re invited to OneMeet';
  const desc = soon ? `${room?.host ? `${room.host} is throwing a listening party.` : 'A listening party on OneMeet.'} Say you’re coming and add songs. It starts by itself, for everyone at once.`
    : room?.now ? `Playing now: ${room.now.title}${room.now.author ? ` by ${room.now.author}` : ''}. Tap to listen together, in sync.` : 'Listen together, in sync. Lock your phone and it keeps playing.';
  const art = (room?.now?.art || '').split('#')[0], cover = art.startsWith('https:') || (config.fakeMusic && art.startsWith(config.fakeMusic)) ? art : ''; // (covers of people's own songs have no address)
  const extra = ['loud', 'guest'].filter(k => q[k]).map(k => `&${k}=1`).join('') + (songOf(q.song) ? `&song=${q.song}` : ''); // "Add a phone", "Scan to add songs", and the song to begin with
  const rest = party ? `&${new URLSearchParams(party)}` : '';
  const target = code.length === 6 ? `/?room=${code}${rest}${extra}` : '/';
  const head = card({ title, desc, image: cover || `${origin}/og.jpg?4`, url: `${origin}/r/${code}${rest.replace('&', '?')}` }), page = await builtPage();
  // An invite is for whoever gets it, not for search engines.
  send(res, 200, HTML, page ? write(page, { code, head, room, guest: !!q.guest, cover }) : leadOn(head, target), { 'Cache-Control': `public, max-age=0, s-maxage=${room ? 60 : 5}`, 'X-Robots-Tag': 'noindex' });
});

// ---------- browser error reports ----------
const words = orNothing(text(5000)); // (an error can say anything: what doesn't fit is left out, and the rest still helps)
const REPORT = object({ message: words, source: words, stack: words, page: words });
export const reportHandler = route('report', { methods: ['POST'], limit: sharedLimit('report', 20, 60 * 1000) }, async ({ req, res }) => {
  const body = await readBody(req, REPORT, 8000), pick = (k, n) => (body[k] || '').slice(0, n);
  count('client_errors');
  // Room codes work like keys, so they're taken out before anything is logged.
  const hide = s => s.replace(/([?&]room=|\/r\/)[A-Z0-9]{6}/gi, '$1(code)');
  log.warn('client_error', { message: hide(pick('message', 300)), source: hide(pick('source', 200)), stack: hide(pick('stack', 1200)), page: hide(pick('page', 200)), ua: String(req.headers['user-agent'] || '').slice(0, 160) });
  json(res, 200, { ok: true });
});

// ---------- operations ----------
/** The process is up. */
export const healthHandler = route('health', {}, ({ res }) => json(res, 200, { ok: true, version: config.version }));
/** Opens a live connection the way this website's visitors do, to check that the live server is up and lets them in. */
async function liveCheck(origin) {
  const t0 = Date.now();
  return new Promise(done => {
    const ws = new WebSocket(`${config.liveUrl.replace(/^http/, 'ws')}/api/socket-io?EIO=4&transport=websocket`, { headers: { origin } });
    const end = (ok, why) => { clearTimeout(timer); try { ws.close(); } catch { /* already closed */ } done({ ok, ms: Date.now() - t0, ...(why ? { why } : {}) }); };
    const timer = setTimeout(() => end(false, 'no answer in 8 seconds: it may be asleep, try again in a minute'), 8000);
    ws.onmessage = ({ data }) => { if (String(data).startsWith('0{')) ws.send('40'); else if (String(data).startsWith('40')) end(true); };
    ws.onerror = () => end(false, 'refused: check that SITE_URL on the live server has this address');
  });
}
// Everybody may ask, so it's looked at once for all who ask within ten seconds.
const mayAskLive = sharedLimit('ready', 60, 60 * 1000);
let lately = { site: '', at: 0, answer: null };
function liveNow(site) {
  if (lately.site !== site || Date.now() - lately.at > 10000) lately = { site, at: Date.now(), answer: liveCheck(site).catch(e => ({ ok: false, why: e.message })) };
  return lately.answer;
}
/** Is everything in order? Storage answers (or isn't used), and so does the live server if it's elsewhere. For people, and for a
 *  service that tells you when something is wrong. A host or load balancer should ask /healthz instead: while storage is away,
 *  rooms carry on in every copy, and taking them all out of use because of it would end the music for everyone. */
export const readyHandler = route('ready', {}, async ({ req, res }) => {
  if (config.liveUrl) {
    if (!(await mayAskLive(whoAsks()))) throw no(429);
    const live = await liveNow(`https://${siteOf(req).host}`);
    return json(res, live.ok ? 200 : 503, { ok: live.ok, live, sources: sources.status(), turn: config.turnUrls.length > 0 });
  }
  const ok = !net.closing && await store.healthy(), saving = savingState();
  // Limits count visitors by address, so a made-up one mustn't be believed. After a deploy, ask with the header
  // X-Forwarded-For: 192.0.2.1 (an address nobody has): "fooled" must stay false.
  const { who, from } = origin(req);
  json(res, ok ? 200 : 503, { ok, version: config.version, up: Math.round(process.uptime()), memory: Math.round(process.memoryUsage.rss() / 1048576), accounts: accountsOn, saving, addresses: { from, fooled: who === '192.0.2.1' }, storage: store.enabled ? (ok ? 'redis' : 'redis is not answering, or full') : 'memory', sources: sources.status(), signIn: !!googleClientId, turn: config.turnUrls.length > 0 });
});
/** /api/sources: can this server reach real music, and can browsers load it early? Open it after a deploy. */
export const sourcesHandler = route('sources', { limit: sharedLimit('check', 20, 60 * 1000) }, async ({ res }) => json(res, 200, await sources.check()));
/** Prometheus metrics. Off until METRICS_TOKEN is set; then send it as a Bearer token. */
export const metricsHandler = route('metrics', {}, ({ req, res }) => {
  if (!config.metricsToken || !same(req.headers.authorization, `Bearer ${config.metricsToken}`)) throw no(404);
  send(res, 200, 'text/plain; version=0.0.4', metricsText());
});

/** An address that doesn't exist. Vercel would show Home there, and search engines would take every typing mistake for a page. */
let nothing = null;
export const nothingHandler = route('nothing', { methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] }, async ({ res }) => {
  nothing ||= await readFile(new URL('../public/404.html', import.meta.url), 'utf8');
  send(res, 404, HTML, nothing, { 'Cache-Control': 'public, max-age=0, s-maxage=3600' });
});

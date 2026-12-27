// HTTP routes shared by the Vercel Functions (api/*.js) and the always-on server (jamroom-server.js).
import { readFile } from 'node:fs/promises';
import { config, iceServers } from './config.js';
import * as store from './store.js';
import * as sources from './sources/index.js';
import { roomPreview } from './jam.js';
import { calendarFile, cleanZone } from './rooms/plan.js';
import { googleClientId, readSession } from './auth.js';
import { accountsOn } from './accounts.js';
import { savingState } from './saving.js';
import { windowLimit } from './limits.js';
import { asking, origin, visitor } from './visitors.js';
import { log, metricsText, count } from './log.js';
import { clean } from './text.js';

// The same list is in vercel.json. tests/unit/server.test.mjs fails when they differ.
export const securityHeaders = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com https://s.ytimg.com https://accounts.google.com/gsi/client",
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com https://www.instagram.com https://accounts.google.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' https: blob: data:",
    "connect-src 'self' wss: https:",
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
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

const json = (res, status, body, cache = 'no-store') => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cache);
  res.end(JSON.stringify(body));
};
const query = req => new URL(req.url, 'http://local').searchParams;
async function readBody(req, max) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size <= max) chunks.push(chunk); } // anything longer is read to its end, but not kept
  if (size > max) throw Object.assign(new Error('Too large'), { status: 413 });
  try { return JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { return {}; }
}

/** Lets the website call this server when it lives at another address (SITE_URL). Returns true when the request is done. */
export function crossSite(req, res) {
  const { origin } = req.headers;
  if (!origin || !config.siteOrigins.includes(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  if (req.method !== 'OPTIONS') return false;
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.statusCode = 204;
  res.end();
  return true;
}

export function configHandler(req, res) {
  json(res, 200, {
    version: config.version, iceServers: iceServers(), turn: config.turnUrls.length > 0, googleClientId: googleClientId || null, analytics: config.analytics,
    sources: sources.status(), sync: store.enabled && !!googleClientId, androidApp: config.androidApp || null, spotify: config.spotifyId || null,
    accounts: accountsOn ? { url: config.supabaseUrl, key: config.supabaseKey } : null, // both are meant to be public
    desk: config.deskUrl && config.deskKey ? { url: config.deskUrl, key: config.deskKey } : null, // for letters to the owner, and for old accounts
  });
}

const allowSearch = windowLimit(90, 60 * 1000);
// What YouTube found stays with the website's own network for a day, and up to a month while it asks again: its searches are few.
const LONG = 'public, s-maxage=86400, stale-while-revalidate=2592000';
/** /api/search?q=…&kind=all|songs|radio|videos. With videos=0, everything but YouTube; typed=1 while somebody is still typing. */
export async function searchHandler(req, res) {
  if (!allowSearch(visitor(req))) return json(res, 429, { ok: false, error: 'You’re searching very fast. Wait a few seconds and try again.' });
  const q = clean(query(req).get('q'), 100);
  const kind = ['songs', 'radio', 'videos'].includes(query(req).get('kind')) ? query(req).get('kind') : 'all';
  if (!q) return json(res, 400, { ok: false, error: 'Type something to search for.' });
  const r = await asking.run(visitor(req), () => sources.search(q, kind, { videos: query(req).get('videos') !== '0', typed: query(req).get('typed') === '1' }));
  if (r.down.length === 3) return json(res, 502, { ok: false, error: 'Search isn’t available right now. Try again in a minute, or paste a link.' });
  json(res, 200, { ok: true, ...r, youtube: sources.status().youtube }, r.down.length ? 'no-store' : kind === 'videos' && r.videos.length ? LONG : 'public, s-maxage=600, stale-while-revalidate=3600');
}
/** /api/match?title=…&artist=…(&bg=1: only what plays with the phone locked): one particular song, for a list somebody brought along. { track } or { track: null, why } */
export async function matchHandler(req, res) {
  if (!allowSearch(visitor(req))) return json(res, 429, { ok: false, error: 'Too many requests. Wait a few seconds.' });
  const title = clean(query(req).get('title'), 160), artist = clean(query(req).get('artist'), 100);
  if (!title) return json(res, 400, { ok: false, error: 'Which song?' });
  const r = await asking.run(visitor(req), () => sources.match({ title, artist, bg: query(req).get('bg') === '1' }));
  json(res, 200, { ok: true, ...r }, r.track ? LONG : 'no-store');
}
/** /api/browse?shelf=trending | desi | genre:lofi | mood:party | radio:hindi */
export async function browseHandler(req, res) {
  if (!allowSearch(visitor(req))) return json(res, 429, { ok: false, error: 'Too many requests. Wait a few seconds.' });
  const shelf = clean(query(req).get('shelf'), 40);
  try {
    const items = await asking.run(visitor(req), () => sources.browse(shelf));
    if (!items) return json(res, 404, { ok: false, error: 'No such shelf.' });
    json(res, 200, { ok: true, items }, items.length ? 'public, s-maxage=900, stale-while-revalidate=86400, stale-if-error=604800' : 'no-store');
  } catch (e) {
    log.warn('shelf_failed', { shelf, message: e.message });
    json(res, 502, { ok: false, error: 'Couldn’t load music right now. Try again in a minute.' });
  }
}

// ---------- library sync for signed-in people ----------
const slim = t => (t && typeof t === 'object' && typeof t.ref === 'string' && ['audius', 'radio', 'youtube', 'jamendo', 'link', 'find'].includes(t.src) ? {
  src: t.src, ref: clean(t.ref, 1000), title: clean(t.title, 200), author: clean(t.author, 100), duration: Math.max(0, Number(t.duration) || 0),
  art: /^https:\/\//.test(t.art || '') ? String(t.art).slice(0, 600) : '', live: !!t.live, at: Number(t.at) || 0, ...(t.was ? { was: clean(t.was, 260) } : {}),
} : null);
/** A song known only by its name travels as [title, artist, seconds]. */
const byName = t => (Array.isArray(t) && typeof t[0] === 'string' && t[0] ? [clean(t[0], 200), clean(t[1], 100), ...(Number(t[2]) > 0 ? [Math.round(Number(t[2]))] : [])] : null);
const songs = (list, max) => (Array.isArray(list) ? list : []).slice(0, max).map(t => byName(t) || slim(t)).filter(Boolean);
export function cleanLibrary(b) {
  return {
    liked: songs(b.liked, 1000), history: songs(b.history, 200), at: Number(b.at) || Date.now(),
    playlists: (Array.isArray(b.playlists) ? b.playlists : []).slice(0, 200).map(p => ({ id: clean(p?.id, 24), name: clean(p?.name, 60) || 'Playlist', at: Number(p?.at) || 0, ...(p?.from ? { from: clean(p.from, 20) } : {}), items: songs(p?.items, 2000) })).filter(p => p.id),
  };
}
const allowLibrary = windowLimit(60, 60 * 1000);
export async function libraryHandler(req, res) {
  const me = readSession(String(req.headers.authorization || '').replace(/^Bearer /, ''));
  if (!me) return json(res, 401, { ok: false, error: 'Sign in to sync your library.' });
  if (!store.enabled) return json(res, 501, { ok: false, error: 'Library sync isn’t set up on this server.' });
  if (!allowLibrary(visitor(req))) return json(res, 429, { ok: false, error: 'Too many requests.' });
  try {
    if (req.method === 'GET') return json(res, 200, { ok: true, library: await store.getLibrary(me.sub) });
    if (req.method === 'PUT') { await store.setLibrary(me.sub, cleanLibrary(await readBody(req, 900000))); return json(res, 200, { ok: true }); }
    if (req.method === 'DELETE') { await store.deleteLibrary(me.sub); return json(res, 200, { ok: true }); }
    json(res, 405, { ok: false });
  } catch (e) {
    if (e.status !== 413) log.error('library', e);
    json(res, e.status || 500, { ok: false, error: e.status === 413 ? 'That library is too big to sync.' : 'Couldn’t sync your library.' });
  }
}

// ---------- invites ----------
const allowPeek = windowLimit(240, 60 * 1000);
/** The party in an invite link (see server/rooms/plan.js), as text. Only the live server can tell whether it's genuine. */
function partyIn(req) {
  const q = query(req);
  if (!/^[0-9a-z]{6,10}$/.test(q.get('t') || '')) return null;
  return Object.fromEntries(['t', 'n', 'o', 'h', 'z', 's'].map(k => [k, String(q.get(k) || '').slice(0, 160)]));
}
/** /api/room/CODE: what an outsider may know about a room. The website asks this to write link previews. */
export async function roomHandler(req, res, codeParam) {
  const code = String(codeParam || '').toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) return json(res, 400, { ok: false });
  if (!allowPeek(visitor(req))) return json(res, 429, { ok: false });
  const room = await roomPreview(code, partyIn(req)).catch(() => null);
  json(res, 200, { ok: true, room: room ? { name: room.name, now: room.now, ...(room.plan ? { host: room.host, plan: { at: room.plan.at, tz: room.plan.tz, started: room.plan.started } } : {}) } : null });
}
/** The room behind a code: from this server, or from the live server when that's somewhere else (it may be asleep: don't wait long). */
async function lookAt(code, party) {
  if (!config.liveUrl) return roomPreview(code, party);
  const r = await fetch(`${config.liveUrl}/api/room/${code}${party ? `?${new URLSearchParams(party)}` : ''}`, { signal: AbortSignal.timeout(2500) });
  return r.ok ? (await r.json()).room : null;
}
function siteOf(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0];
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].replace(/[^\w.:-]/g, '');
  return { host, origin: `${proto === 'http' ? 'http' : 'https'}://${host}` };
}
const codeOf = (req, code) => String(code || query(req).get('code') || '').toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 6);
const longDate = (at, tz) => new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: tz || 'UTC', timeZoneName: 'short' }).format(at);

/** /calendar?code=…: the party as a calendar file, with a reminder ten minutes before. */
export async function calendarHandler(req, res) {
  const code = codeOf(req), party = partyIn(req), { origin, host } = siteOf(req);
  if (code.length !== 6 || !party || !allowPeek(visitor(req))) return json(res, 400, { ok: false });
  const room = await lookAt(code, party).catch(() => null);
  const text = calendarFile({ code, name: room?.name || 'OneMeet party', at: room?.plan?.at || parseInt(party.t, 36), link: `${origin}/r/${code}?${new URLSearchParams(party)}`, site: host });
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="humtaal-party.ics"');
  res.setHeader('Cache-Control', 'no-store');
  res.end(text);
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** /r/CODE: a tiny page with link-preview tags for WhatsApp, Instagram and others, which then opens the room. */
export async function inviteHandler(req, res, codeParam) {
  const code = codeOf(req, codeParam), party = partyIn(req), { origin } = siteOf(req);
  const room = code.length === 6 ? await lookAt(code, party).catch(() => null) : null;
  // The live server may be asleep. Then the time is taken from the link, but not its names: those could be anyone's words.
  const at = room ? room.plan?.at : party && parseInt(party.t, 36), soon = at > Date.now() && !room?.plan?.started;
  const when = soon ? longDate(at, cleanZone(room?.plan?.tz || party?.z)) : '';
  const title = soon ? `${room ? `${room.name}: ` : 'You’re invited: '}${when}` : room ? `Join “${room.name}” on OneMeet` : 'You’re invited to OneMeet';
  const desc = soon ? `${room?.host ? `${room.host} is throwing a listening party.` : 'A listening party on OneMeet.'} Say you’re coming and add songs. It starts by itself, for everyone at once.`
    : room?.now ? `Playing now: ${room.now.title}${room.now.author ? ` by ${room.now.author}` : ''}. Tap to listen together, in sync.` : 'Listen together, in sync. Lock your phone and it keeps playing.';
  const image = /^https:/.test(room?.now?.art || '') ? room.now.art.split('#')[0] : `${origin}/og.jpg?2`;
  const extra = ['loud', 'guest'].filter(k => query(req).get(k) === '1').map(k => `&${k}=1`).join(''); // "Add a phone", "Scan to add songs"
  const rest = party ? `&${new URLSearchParams(party)}` : '';
  const target = code.length === 6 ? `/?room=${code}${rest}${extra}` : '/';
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
  res.setHeader('X-Robots-Tag', 'noindex'); // an invite is for whoever gets it, not for search engines
  res.end(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="OneMeet">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(image)}"><meta property="og:url" content="${esc(`${origin}/r/${code}${rest.replace('&', '?')}`)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${esc(image)}">
<meta name="theme-color" content="#000000">
<meta http-equiv="refresh" content="0;url=${esc(target)}">
<link rel="icon" type="image/svg+xml" href="/icons/icon.svg">
</head><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#fff;font:18px system-ui,sans-serif">
<p>Opening OneMeet… <a style="color:#fff" href="${esc(target)}">Continue</a></p>
</body></html>`);
}

// ---------- browser error reports ----------
const allowReport = windowLimit(20, 60 * 1000);
export async function reportHandler(req, res) {
  if (!allowReport(visitor(req))) return json(res, 429, { ok: false });
  const body = await readBody(req, 8000).catch(() => ({}));
  const pick = (k, n) => (typeof body?.[k] === 'string' ? body[k] : '').slice(0, n);
  count('client_errors');
  // Room codes work like keys, so they're taken out before anything is logged.
  const hide = s => s.replace(/([?&]room=|\/r\/)[A-Z0-9]{6}/gi, '$1(code)');
  log.warn('client_error', { message: hide(pick('message', 300)), source: hide(pick('source', 200)), stack: hide(pick('stack', 1200)), page: hide(pick('page', 200)), ua: String(req.headers['user-agent'] || '').slice(0, 160) });
  json(res, 200, { ok: true });
}

// ---------- operations ----------
/** The process is up. */
export const healthHandler = (req, res) => json(res, 200, { ok: true, version: config.version });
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
/** Is everything in order? Storage answers (or isn't used), and so does the live server if it's elsewhere. For people, and for a
 *  service that tells you when something is wrong. A host or load balancer should ask /healthz instead: while storage is away,
 *  rooms carry on in every copy, and taking them all out of use because of it would end the music for everyone. */
export async function readyHandler(req, res) {
  if (config.liveUrl) {
    const site = `https://${String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()}`;
    const live = await liveCheck(site).catch(e => ({ ok: false, why: e.message }));
    return json(res, live.ok ? 200 : 503, { ok: live.ok, live, sources: sources.status(), turn: config.turnUrls.length > 0 });
  }
  const ok = await store.healthy(), saving = savingState();
  // Limits count visitors by address, so a made-up one mustn't be believed. After a deploy, ask with the header
  // X-Forwarded-For: 192.0.2.1 (an address nobody has): "fooled" must stay false.
  const { who, from } = origin(req);
  json(res, ok ? 200 : 503, { ok, version: config.version, up: Math.round(process.uptime()), memory: Math.round(process.memoryUsage.rss() / 1048576), accounts: accountsOn, saving, addresses: { from, fooled: who === '192.0.2.1' }, storage: store.enabled ? (ok ? 'redis' : 'redis is not answering, or full') : 'memory', sources: sources.status(), signIn: !!googleClientId, turn: config.turnUrls.length > 0 });
}
/** /api/sources: can this server reach real music, and can browsers load it early? Open it after a deploy. */
export const sourcesHandler = async (req, res) => json(res, 200, await sources.check().catch(e => ({ error: e.message })));
/** Prometheus metrics. Off until METRICS_TOKEN is set; then send it as a Bearer token. */
export function metricsHandler(req, res) {
  if (!config.metricsToken || req.headers.authorization !== `Bearer ${config.metricsToken}`) return json(res, 404, { ok: false });
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/plain; version=0.0.4');
  res.setHeader('Cache-Control', 'no-store');
  res.end(metricsText());
}

/** An address that doesn't exist. Vercel would show Home there, and search engines would take every typing mistake for a page. */
let nothing = null;
export async function nothingHandler(req, res) {
  nothing ||= await readFile(new URL('../public/404.html', import.meta.url), 'utf8');
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600');
  res.end(nothing);
}

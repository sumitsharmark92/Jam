// OneMeet as one always-on server (Railway, Render, Fly.io, Docker, a VPS or your laptop):
// serves the website from dist/ and runs the realtime server. `npm run build && npm start`.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { attachJam, stopping } from './server/jam.js';
import { shareSecret } from './server/auth.js';
import { config } from './server/config.js';
import { log } from './server/log.js';
import * as store from './server/store.js';
import * as h from './server/http.js';
import { SOCKET_OPTIONS } from './server/socket-options.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(compression());
const headers = { ...h.securityHeaders };
// Tests play their tones from another local address, and keep accounts at one; a real site never needs this.
const allow = (where, url) => { headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace(where, `$1 ${url}`); };
if (config.fakeMusic) allow(/(img-src|media-src|connect-src)/g, config.fakeMusic);
if (/^http:\/\/localhost/.test(config.deskUrl)) allow(/(connect-src)/, config.deskUrl);
app.use((req, res, next) => { for (const [k, v] of Object.entries(headers)) res.setHeader(k, v); next(); });
app.use((req, res, next) => { if (!h.crossSite(req, res)) next(); });
// Express doesn't notice when an async route fails. Then nobody would answer the browser.
const safe = route => async (req, res, next) => { try { await route(req, res, req.params.code); } catch (e) { next(e); } };
app.get('/api/config', safe(h.configHandler));
app.get('/api/search', safe(h.searchHandler));
app.get('/api/browse', safe(h.browseHandler));
app.get('/api/match', safe(h.matchHandler));
app.all('/api/library', safe(h.libraryHandler));
app.post('/api/report', safe(h.reportHandler));
app.get('/api/room/:code', safe(h.roomHandler));
app.get('/r/:code', safe(h.inviteHandler));
app.get('/calendar', safe(h.calendarHandler));
app.get('/healthz', safe(h.healthHandler));
app.get('/readyz', safe(h.readyHandler));
app.get('/api/sources', safe(h.sourcesHandler));
app.get('/metrics', safe(h.metricsHandler));
app.use(express.static(path.join(dir, 'dist'), {
  extensions: ['html'], // /privacy and /terms
  dotfiles: 'allow', // /.well-known: which Android app belongs to this site
  setHeaders(res, file) {
    const has = d => file.includes(`${path.sep}${d}${path.sep}`);
    if (file.endsWith('sw.js') || file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    else if (has('assets') || has('fonts')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else res.setHeader('Cache-Control', has('icons') || has('stage') ? 'public, max-age=604800' : 'public, max-age=3600');
  },
}));
app.get('/spotify', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(dir, 'dist', 'index.html')); }); // back from Spotify's sign-in, see src/features/bring/spotify.js
const notFound = path.join(dir, 'dist', '404.html');
app.use((req, res) => res.status(404).sendFile(notFound));
// Something broke, or an address made no sense. Say so without showing our file names.
app.use((e, req, res, next) => {
  if (res.headersSent) return next(e);
  const status = e.status >= 400 && e.status < 500 ? e.status : 500;
  if (status === 500) log.error('request', e);
  if (req.path.startsWith('/api/')) return res.status(status).json({ ok: false });
  res.status(status).sendFile(notFound);
});

// The host's proxy keeps its connections to this server open to use them again. If this side closes one first (Node does after
// 5 seconds), a request that was just sent over it fails: a "502" for someone. So this side waits longer than the proxies do.
const server = http.createServer({ keepAliveTimeout: 120000 }, app);
const io = new Server(server, SOCKET_OPTIONS);
if (store.enabled) io.adapter(createAdapter(...store.news()));
attachJam(io);
await shareSecret();
server.listen(config.port, () => log.info('started', { port: config.port, version: config.version, storage: store.enabled ? 'redis' : 'memory', signsWith: config.sessionSecret ? 'SESSION_SECRET' : 'a secret of its own' }));

// Deploys and restarts: save, tell the other copies, let browsers reconnect to them, then exit.
let closing = false;
async function stop(code) {
  if (closing) return;
  closing = true;
  setTimeout(() => process.exit(code), 5000).unref();
  await stopping().catch(e => log.error('stopping', e));
  io.close(() => process.exit(code));
  server.closeIdleConnections();
  // Node waits until every connection is closed. A phone that lost its signal never answers the goodbye, and nobody can come
  // back before this is over.
  setTimeout(() => process.exit(code), 1000).unref();
}
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { log.info('stopping', { signal }); stop(0); });
process.on('unhandledRejection', e => log.error('unhandled', e));
// A mistake nobody expected: what else is broken now, nobody knows. So this copy saves and ends, and the host starts a fresh one.
process.on('uncaughtException', e => { log.error('uncaught', e); stop(1); });

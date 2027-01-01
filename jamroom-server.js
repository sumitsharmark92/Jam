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
import { flooded, no, refuse } from './server/door.js';
import { SOCKET_OPTIONS } from './server/socket-options.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
const headers = { ...h.securityHeaders };
const allow = (where, url) => { headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace(where, `$1 ${url}`); };
if (config.googleClientId) for (const [where, url] of [[/(script-src)/, 'https://accounts.google.com/gsi/client'], [/(frame-src)/, 'https://accounts.google.com'], [/(style-src(?:-elem)?)(?= )/g, 'https://accounts.google.com/gsi/style']]) allow(where, url);
// Tests play their tones from another local address, and keep accounts at one; a real site never needs this.
if (config.fakeMusic) allow(/(img-src|media-src|connect-src)/g, config.fakeMusic);
if (/^http:\/\/localhost/.test(config.deskUrl)) allow(/(connect-src)/, config.deskUrl);
app.use((req, res, next) => { for (const [k, v] of Object.entries(headers)) res.setHeader(k, v); next(); });
app.use((req, res, next) => { if (!flooded(req, res) && !h.crossSite(req, res)) next(); });
app.use(compression());
// (Every address takes every method, because the handlers themselves say which ones they know.)
for (const [address, handler] of Object.entries({
  '/api/config': h.configHandler, '/api/search': h.searchHandler, '/api/browse': h.browseHandler, '/api/match': h.matchHandler, '/api/library': h.libraryHandler, '/api/report': h.reportHandler,
  '/api/room/:code': h.roomHandler, '/r/:code': h.inviteHandler, '/calendar': h.calendarHandler, '/healthz': h.healthHandler, '/readyz': h.readyHandler, '/api/sources': h.sourcesHandler, '/metrics': h.metricsHandler,
})) app.all(address, (req, res) => handler(req, res, req.params.code));
app.use('/api', (req, res) => refuse(res, no(404)));
const page = (res, name) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(dir, 'dist', `${name}.html`)); };
app.get('/', (req, res) => page(res, h.pageFor(req.query, req.headers['user-agent']))); // the homepage or the app
app.use(express.static(path.join(dir, 'dist'), {
  index: false,
  extensions: ['html'], // /privacy, /terms, /jam and /welcome
  dotfiles: 'allow', // /.well-known: which Android app belongs to this site
  setHeaders(res, file) {
    const has = d => file.includes(`${path.sep}${d}${path.sep}`);
    if (file.endsWith('sw.js') || file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    else if (has('assets') || has('fonts')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else res.setHeader('Cache-Control', has('icons') || has('stage') ? 'public, max-age=604800' : 'public, max-age=3600');
  },
}));
app.get('/spotify', (req, res) => page(res, 'jam')); // back from Spotify's sign-in, see src/features/bring/spotify.js
const notFound = path.join(dir, 'dist', '404.html');
app.use((req, res) => res.status(404).sendFile(notFound));
// Something broke, or an address made no sense. Say so without showing our file names.
app.use((e, req, res, next) => {
  if (res.headersSent) return next(e);
  if (req.path.startsWith('/api/')) return refuse(res, e);
  const status = e.status >= 400 && e.status < 500 ? e.status : 500;
  if (status === 500) log.error('request', e);
  res.status(status).sendFile(notFound);
});

// The host's proxy keeps its connections to this server open to use them again. If this side closes one first (Node does after
// 5 seconds), a request that was just sent over it fails: a "502" for someone. So this side waits longer than the proxies do.
// A request itself has to arrive quickly, so that nobody can hold a place here by sending it letter by letter.
const server = http.createServer({ keepAliveTimeout: 120000, headersTimeout: 20000, requestTimeout: 30000, connectionsCheckingInterval: 5000, maxHeaderSize: 16384 }, app);
server.maxHeadersCount = 100;
server.maxConnections = config.maxConnections + 1000; // the live ones, and room for pages
server.setTimeout(150000); // a connection on which nothing moves at all, like a download that nobody takes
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
  const over = () => store.close().finally(() => process.exit(code));
  io.close(over);
  server.closeIdleConnections();
  // Node waits until every connection is closed. A phone that lost its signal never answers the goodbye, and nobody can come
  // back before this is over.
  setTimeout(over, 1000).unref();
}
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { log.info('stopping', { signal }); stop(0); });
process.on('unhandledRejection', e => log.error('unhandled', e));
// A mistake nobody expected: what else is broken now, nobody knows. So this copy saves and ends, and the host starts a fresh one.
process.on('uncaughtException', e => { log.error('uncaught', e); stop(1); });

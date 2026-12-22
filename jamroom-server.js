// JamRoom as one always-on server (Railway, Render, Fly.io, Docker, a VPS or your laptop):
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
// Tests play their tones from another local address; a real site never needs this.
if (config.fakeMusic) headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace(/(img-src|media-src|connect-src)/g, `$1 ${config.fakeMusic}`);
app.use((req, res, next) => { for (const [k, v] of Object.entries(headers)) res.setHeader(k, v); next(); });
app.use((req, res, next) => { if (!h.crossSite(req, res)) next(); });
app.get('/api/config', h.configHandler);
app.get('/api/search', h.searchHandler);
app.get('/api/browse', h.browseHandler);
app.all('/api/library', h.libraryHandler);
app.post('/api/report', h.reportHandler);
app.get('/api/room/:code', (req, res) => h.roomHandler(req, res, req.params.code));
app.get('/r/:code', (req, res) => h.inviteHandler(req, res, req.params.code));
app.get('/calendar', h.calendarHandler);
app.get('/healthz', h.healthHandler);
app.get('/readyz', h.readyHandler);
app.get('/api/sources', h.sourcesHandler);
app.get('/metrics', h.metricsHandler);
app.use(express.static(path.join(dir, 'dist'), {
  extensions: ['html'], // /privacy and /terms
  setHeaders(res, file) {
    const has = d => file.includes(`${path.sep}${d}${path.sep}`);
    if (file.endsWith('sw.js') || file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    else if (has('assets') || has('fonts')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else res.setHeader('Cache-Control', has('icons') ? 'public, max-age=604800' : 'public, max-age=3600');
  },
}));
app.use((req, res) => res.status(404).sendFile(path.join(dir, 'dist', '404.html')));

const server = http.createServer(app);
const io = new Server(server, SOCKET_OPTIONS);
if (store.enabled) io.adapter(createAdapter(store.redis(), store.duplicate()));
attachJam(io);
await shareSecret();
server.listen(config.port, () => log.info('started', { port: config.port, version: config.version, storage: store.enabled ? 'redis' : 'memory', signsWith: config.sessionSecret ? 'SESSION_SECRET' : 'a secret of its own' }));

// Deploys and restarts: tell the other copies, let browsers reconnect to them, then exit.
let closing = false;
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, async () => {
  if (closing) return;
  closing = true;
  log.info('stopping', { signal });
  setTimeout(() => process.exit(0), 5000).unref();
  await stopping();
  io.close(() => process.exit(0));
  server.closeIdleConnections();
});
process.on('unhandledRejection', e => log.error('unhandled', e));

// Vercel Function: the Socket.IO live server (WebSocket transport only).
// Off when LIVE_URL is set, because then the live server runs somewhere else. On Vercel it needs Redis
// (REDIS_URL) to work well: people in one room can land on different copies of this function.
import http from 'node:http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { shareSecret } from '../server/auth.js';
import { config } from '../server/config.js';
import { attachJam, stopping } from '../server/jam.js';
import * as store from '../server/store.js';
import { SOCKET_OPTIONS } from '../server/socket-options.js';

// Anything that isn't a Socket.IO request gets a quick 404 instead of hanging.
const server = http.createServer((req, res) => { res.statusCode = 404; res.end('Not found'); });
if (config.liveUrl) server.on('upgrade', (req, socket) => socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'));
else {
  const io = new Server(server, SOCKET_OPTIONS);
  // With Redis, messages reach people connected to other copies of this function.
  if (store.enabled) io.adapter(createAdapter(store.redis(), store.duplicate()));
  attachJam(io);
  await shareSecret();
  process.on('SIGTERM', () => { stopping().catch(() => {}); }); // Vercel is retiring this copy; phones reconnect to another
}

export default server;

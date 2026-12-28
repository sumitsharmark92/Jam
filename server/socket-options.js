// Socket.IO settings shared by the always-on server and the Vercel Function.
import { config } from './config.js';
import { windowLimit } from './limits.js';
import { hasRoom, visitor } from './visitors.js';

const host = url => { try { return new URL(url).host; } catch { return ''; } };
/** Browsers say which page opens a connection. Only this site's own pages may: another site can't act in someone's room. */
export function fromOurSite({ headers }) {
  const { origin } = headers;
  if (!origin) return true; // not a browser
  const here = [headers.host, ...String(headers['x-forwarded-host'] || '').split(',').map(s => s.trim())];
  return here.includes(host(origin)) || config.siteOrigins.includes(origin);
}

const mayConnect = windowLimit(600, 60 * 1000); // new connections from one address. A whole hostel may lose its Wi-Fi and come back at once
export const SOCKET_OPTIONS = {
  path: '/api/socket-io',
  addTrailingSlash: false,
  transports: ['websocket'],
  serveClient: false, // the page has its own copy
  // Phones with a locked screen answer more slowly, so give them time before calling them gone.
  pingInterval: 20000,
  pingTimeout: 40000,
  maxHttpBufferSize: 1e6,
  allowRequest: (req, done) => { const no = !fromOurSite(req) ? 'This page can’t use OneMeet’s live server' : !hasRoom(visitor(req)) || !mayConnect(visitor(req)) ? 'Too many connections' : null; done(no, !no); },
};

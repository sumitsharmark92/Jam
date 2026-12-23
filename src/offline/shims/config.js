// The server's settings when it runs inside a browser: small, private and with nothing to sign in to.
import { randomBytes } from './crypto.js';

export const config = {
  version: __VERSION__, port: 0, onVercel: false, analytics: false, redisUrl: '', logLevel: 'error', metricsToken: '', liveUrl: '', siteOrigins: [], googleClientId: '',
  sessionSecret: randomBytes(32).toString('hex'), secretFile: '', youtubeKey: '', audiusHosts: [], audiusKey: '', radioHosts: [], jamendoId: '', fakeMusic: '',
  turnUrls: [], turnUser: '', turnPass: '', maxRooms: 3, maxPeople: 24, relayMbPerDay: 0, limitScale: 20, hostGraceMs: 45000, beatMs: 15000, dropMs: 12000,
};
export const iceServers = () => [];

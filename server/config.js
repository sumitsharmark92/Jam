// Every setting the server reads from the environment, in one place. All of them are optional.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const env = process.env;
const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);
const list = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

export const config = {
  version: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
  port: num(env.PORT, 3000),
  onVercel: !!env.VERCEL,
  analytics: !!env.VERCEL && env.VERCEL_ANALYTICS === '1', // visitor counts by Vercel, without cookies; turn it on there too
  redisUrl: env.REDIS_URL || env.KV_URL || env.UPSTASH_REDIS_URL || '',
  logLevel: env.LOG_LEVEL || (env.NODE_ENV === 'test' ? 'error' : 'info'),
  metricsToken: env.METRICS_TOKEN || '',
  // When the website and the live server are on different hosts:
  liveUrl: (env.LIVE_URL || '').replace(/\/+$/, ''),                    // set on the website: where the live server is
  siteOrigins: list(env.SITE_URL).map(u => u.replace(/\/+$/, '')),     // set on the live server: which websites may use it
  // People
  googleClientId: env.GOOGLE_CLIENT_ID || '',
  sessionSecret: env.SESSION_SECRET || '',
  secretFile: env.SECRET_FILE || '.jamroom-secret',
  // Everyone's a guest with a name: no accounts, no passwords. SIGN_IN=on brings accounts and saved history back (Supabase, see
  // supabase/README.md). The database's address and key are public; the record key is a secret of the live server.
  supabaseUrl: env.SIGN_IN === 'on' ? (env.SUPABASE_URL || '').replace(/\/+$/, '') : '',
  supabaseKey: env.SIGN_IN === 'on' ? (env.SUPABASE_PUBLISHABLE_KEY || '').trim() : '',
  // Without accounts it's still where letters and reports to the owner go, and where old accounts can be deleted.
  deskUrl: (env.SUPABASE_URL || '').replace(/\/+$/, ''),
  deskKey: (env.SUPABASE_PUBLISHABLE_KEY || '').trim(),
  recordKey: env.SUPABASE_RECORD_KEY || '',
  // Music
  youtubeKey: env.YOUTUBE_API_KEY || '',
  youtubeSearches: num(env.YOUTUBE_SEARCHES_PER_DAY, 100), // what YouTube gives a site for free
  audiusHosts: list(env.AUDIUS_API).length ? list(env.AUDIUS_API) : ['https://api.audius.co', 'https://discoveryprovider.audius.co'],
  audiusKey: env.AUDIUS_API_KEY || '',
  radioHosts: list(env.RADIO_API).length ? list(env.RADIO_API) : ['https://de1.api.radio-browser.info', 'https://fi1.api.radio-browser.info', 'https://all.api.radio-browser.info'],
  jamendoId: env.JAMENDO_CLIENT_ID || '',
  fakeMusic: env.JAM_FAKE_MUSIC || '', // tests only: base URL of generated test tones
  androidApp: /^https:\/\//.test(env.ANDROID_APP_URL || '') ? env.ANDROID_APP_URL : '', // where people get the Android app, once it can be had
  // Notifications (Web Push): a pair of keys, made with `node server/push-keys.js`. Only the live server needs them.
  spotifyId: /^[0-9a-f]{32}$/.test(env.SPOTIFY_CLIENT_ID || '') ? env.SPOTIFY_CLIENT_ID : '', // public. Its secret isn't needed, and has no place here
  pushPublic: (env.PUSH_PUBLIC_KEY || '').trim(),
  pushPrivate: (env.PUSH_PRIVATE_KEY || '').trim(),
  pushTest: env.JAM_PUSH_TEST || '', // tests only: a pretend push service
  // Calls between browsers
  turnUrls: list(env.TURN_URL),
  turnUser: env.TURN_USERNAME || '',
  turnPass: env.TURN_CREDENTIAL || '',
  turnSecret: env.TURN_SECRET || '', // better than those two: every visitor gets a password of their own, good for a day
  // Limits
  maxRooms: num(env.MAX_ROOMS, 3000),
  maxPeople: num(env.MAX_PEOPLE_PER_ROOM, 200),
  maxConnections: num(env.MAX_CONNECTIONS, 5000),               // open at the same time, on this copy of the server
  maxPerAddress: num(env.MAX_CONNECTIONS_PER_ADDRESS, 500) * num(env.JAM_LIMIT_SCALE, 1), // a whole hostel can share one address
  // Which header holds a visitor's address. It has to be one that the host itself writes, because visitors can send any
  // header they like (see visitors.js). Known hosts are recognised by a setting they always give.
  addressFrom: list(env.CLIENT_IP_HEADER || (env.VERCEL ? 'x-forwarded-for' : env.RENDER ? 'cf-connecting-ip,x-forwarded-for' : env.FLY_APP_NAME ? 'fly-client-ip' : env.RAILWAY_PROJECT_ID ? 'x-real-ip' : '')).map(h => h.toLowerCase()),
  relayMbPerDay: num(env.RELAY_MB_PER_DAY, 0), // people's own songs passed on through the server; 0 means no limit
  // Load tests come from one address, so they need a higher per-visitor limit.
  limitScale: num(env.JAM_LIMIT_SCALE, 1),
  // Tests shorten these waits.
  hostGraceMs: num(env.JAM_HOST_GRACE_MS, 45000), // how long a host may be gone before someone else takes over
  beatMs: num(env.JAM_BEAT_MS, 15000),            // how often a server copy tells the others it's alive
  dropMs: num(env.JAM_DROP_MS, 12000),            // how long someone keeps their place after losing signal
  saveMs: num(env.JAM_SAVE_MS, 10000),            // how often what happened in rooms goes to the database
};

// The publishable key goes to every browser. A secret one opens the whole database, so with that one nothing is built or started.
// Supabase's older keys all look alike: which kind it is stands in their middle part.
const roleOf = key => { try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role; } catch { return ''; } };
if (config.deskKey.startsWith('sb_secret_') || !['', 'anon', undefined].includes(roleOf(config.deskKey))) {
  throw new Error('SUPABASE_PUBLISHABLE_KEY holds a secret key. Use the publishable one, because this value goes to every browser. If the secret one was ever online, replace it in Supabase.');
}

export function iceServers() {
  const servers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (config.turnUrls.length && config.turnSecret) { // what coturn calls use-auth-secret: the name says until when, and the password proves that it's from us
    const username = `${Math.floor(Date.now() / 1000) + 86400}:onemeet`;
    servers.push({ urls: config.turnUrls, username, credential: createHmac('sha1', config.turnSecret).update(username).digest('base64') });
  } else if (config.turnUrls.length) servers.push({ urls: config.turnUrls, username: config.turnUser, credential: config.turnPass });
  return servers;
}

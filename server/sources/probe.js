// Can browsers play what's at this address, and load it early? Whoever runs the site can ask that (see check() in index.js). The
// address may have been written by a stranger, though: anybody can add a station to the radio list. So it's followed like a
// browser outside would do it, and never into a private network, where it could reach machines that trust their neighbours.
import dns from 'node:dns';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { UA } from './util.js';

const closed = new BlockList(); // everything that isn't a public address: private networks, this machine, a host's own services, test and spare ranges
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) closed.addSubnet(ip, bits);
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) closed.addSubnet(ip, bits, 'ipv6');
const open6 = new BlockList();
open6.addSubnet('2000::', 3, 'ipv6'); // the only part of IPv6 that's public
/** Is this the address of a machine on the open internet? */
export function isPublic(ip) {
  const kind = isIP(ip);
  return kind === 4 ? !closed.check(ip) : kind === 6 && open6.check(ip, 'ipv6') && !closed.check(ip, 'ipv6');
}

const STEPS = 6, PATIENCE = 8000;
/** One step: { status, headers }. It says who's asking: some stations turn away (401) whoever doesn't. The connection goes to the very address that was checked, so a name that changes in between is no way round it. */
const step = (url, { get, mayGo }) => new Promise((ok, no) => {
  const { hostname, protocol } = new URL(url), literal = hostname.replace(/^\[|\]$/g, '');
  const secret = () => new Error('leads into a private network');
  if (protocol !== 'https:' && get === https.get) return no(new Error('isn’t https'));
  if (isIP(literal) && !mayGo(literal)) return no(secret());
  const lookup = (host, options, done) => dns.lookup(host, { ...options, all: true }, (e, list) => {
    if (e || !list.length) return done(e || new Error('has no address'));
    if (!list.every(a => mayGo(a.address))) return done(secret());
    if (options.all) done(null, list); else done(null, list[0].address, list[0].family);
  });
  const req = get(url, { lookup, agent: false, headers: { origin: 'https://onemeet.example', range: 'bytes=0-1', accept: '*/*', 'user-agent': UA }, signal: AbortSignal.timeout(PATIENCE) }, res => { ok({ status: res.statusCode, headers: res.headers }); res.destroy(); });
  req.on('error', no);
});
/** Follows the address: { ok, loadsEarly, steps, ms }. (Tests knock on this machine, over http.) */
export async function probe(url, { get = https.get, mayGo = isPublic } = {}) {
  const t0 = Date.now(), steps = [];
  try {
    for (let next = url; next && steps.length < STEPS;) {
      const { status, headers } = await step(next, { get, mayGo });
      steps.push({ host: new URL(next).host, status, cors: headers['access-control-allow-origin'] || '', type: headers['content-type'] || '' });
      next = status >= 300 && status < 400 && headers.location ? new URL(headers.location, next).href : null;
    }
  } catch (e) { return { ok: false, error: e.message, steps, ms: Date.now() - t0 }; }
  const last = steps.at(-1);
  return { ok: last.status === 200 || last.status === 206, loadsEarly: steps.every(s => s.cors === '*'), steps, ms: Date.now() - t0 };
}

// Who is asking: where a visitor comes from, how many connections they have open, and whom the work at hand is for.
// Only limits use this. An address is never logged, and storage only gets a mark made from it (see sharedLimit in limits.js).
import { AsyncLocalStorage } from 'node:async_hooks';
import { BlockList, isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';

const inside = new BlockList(); // addresses of our own machines and networks, never of a visitor from outside
for (const [ip, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['100.64.0.0', 10]]) inside.addSubnet(ip, bits);
for (const [ip, bits] of [['::1', 128], ['fc00::', 7], ['fe80::', 10]]) inside.addSubnet(ip, bits, 'ipv6');

/** One address, as who it stands for. With IPv6 everyone gets a whole block of addresses (a /64) to use, so the block is the visitor. */
function read(text) {
  const ip = String(text || '').trim().toLowerCase().replace(/^\[(.+)\](:\d+)?$/, '$1').replace(/^([\d.]+):\d+$/, '$1').replace(/^::ffff:(?=[\d.]+$)/, '').replace(/%.*$/, '');
  const kind = isIP(ip);
  if (!kind) return null;
  if (kind === 4) return { who: ip, ours: inside.check(ip) };
  const [head, tail] = ip.split('::').map(half => (half ? half.split(':') : []));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return { who: groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':'), ours: inside.check(ip, 'ipv6') };
}
/** Where a visitor comes from. Anyone can send an X-Forwarded-For header with
 *  whatever they like in it, so it counts only as far as a machine of ours wrote it: from its end, up to the first address outside. */
export function origin(req, headers = config.addressFrom) {
  for (const name of headers) {
    const named = read(String(req.headers?.[name] || '').split(',')[0]);
    if (named) return { who: named.who, from: name };
  }
  let at = read(req.address || req.socket?.remoteAddress), from = 'connection';
  for (const claim of String(req.headers?.['x-forwarded-for'] || '').split(',').reverse()) {
    const before = at?.ours && read(claim);
    if (!before) break;
    at = before; from = 'x-forwarded-for';
  }
  return { who: at?.who || 'unknown', from };
}
export const visitor = req => origin(req).who;
/** What the work at hand is for: { who, ref }. `who` asked for it, so that one person's questions can't hold up everyone else's (see
 *  sources/util.js). `ref` is a name for this one request or message, the same in every line of the log that belongs to it. */
export const asking = new AsyncLocalStorage();
export const whoAsks = () => asking.getStore()?.who || '';
export const newRef = () => randomUUID().slice(0, 13);

/** Connections that are open now. One computer can't take every place. */
const open = new Map();
let all = 0;
export const connections = () => all;
export const hasRoom = who => all < config.maxConnections && (open.get(who) || 0) < config.maxPerAddress;
/** Counts a connection. Call what it returns when the connection closes. */
export function connected(who) {
  all++;
  open.set(who, (open.get(who) || 0) + 1);
  return () => {
    all--;
    if (open.get(who) > 1) open.set(who, open.get(who) - 1); else open.delete(who);
  };
}

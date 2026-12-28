// What every web request goes through before a handler (http.js) sees it, on the always-on server and on Vercel alike: the right
// method, from our own pages, only the fields we know, and not too much, too often or too long. When something breaks, the visitor
// gets a short answer that shows nothing of the inside, with a name (ref) that finds the whole story in the log.
import { check, object } from './check.js';
import { windowLimit } from './limits.js';
import { count, log, timing } from './log.js';
import { fromOurSite } from './socket-options.js';
import { asking, newRef, visitor, whoAsks } from './visitors.js';

const PATIENCE_MS = 20000; // nobody waits longer for an answer
const SLOW_MS = 3000;      // worth a line in the log
const DEEP = 24;           // lists inside lists, in what somebody sends
const SPARE = 4e6;         // bytes too many that are still read (and thrown away), so that the browser gets to see our "too much"
const SAYS = {
  400: 'That request doesn’t make sense.', 403: 'Only OneMeet’s own pages can do that.', 404: 'There’s nothing here.', 405: 'That can’t be done here.', 413: 'That’s too much at once.',
  415: 'Only JSON is understood here.', 429: 'Too many requests. Wait a few seconds.', 500: 'Something went wrong here. Try again in a moment.', 503: 'That took too long. Try again in a moment.',
};
/** For a handler to say no: `throw no(429)`, or with words of its own. */
export const no = (status, says = SAYS[status], headers = {}) => Object.assign(new Error(says), { status, says, headers });

/** An answer. Only the first one counts: a handler that took too long finds that the visitor was told already. */
export function send(res, status, type, body, headers = {}) {
  if (res.headersSent || res.writableEnded) return;
  res.statusCode = status;
  for (const [k, v] of Object.entries({ 'Content-Type': type, 'Cache-Control': 'no-store', ...headers })) res.setHeader(k, v);
  res.end(body);
}
export const json = (res, status, body, cache = 'no-store', headers = {}) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(body), { 'Cache-Control': cache, ...headers });
/** Tells the visitor that it didn't work, and the log why. */
export function refuse(res, e, route = '') {
  const ours = e.says !== undefined, status = e.status >= 400 && e.status < 600 ? e.status : 500, ref = res.getHeader('X-Request-Id') || newRef();
  if (!ours && status >= 500) log.error('request', e, { ref, route });
  else if (status >= 500) log.warn('request', { ref, route, status, message: e.message });
  if (res.headersSent) return res.destroy(); // half an answer is out: better cut off than wrong
  res.setHeader('X-Request-Id', ref);
  json(res, status, { ok: false, error: ours ? e.says : SAYS[status] || SAYS[status < 500 ? 400 : 500], ref }, 'no-store', { ...(status === 429 ? { 'Retry-After': '10' } : {}), ...e.headers });
}

/** Makes a handler for one address. It gets { req, res, q: the fields after the question mark, param: a piece of the address itself }.
 *  `fields`: what they may be (see check.js); others are left out, and one that doesn't fit is refused.
 *  `limit`: how often (see limits.js), and `tooFast`: what to say then. */
export const route = (name, { methods = ['GET'], fields = object({}), limit = null, tooFast }, handler) => (req, res, param) => asking.run({ who: visitor(req), ref: newRef() }, async () => {
  const t0 = performance.now();
  res.setHeader('X-Request-Id', asking.getStore().ref);
  res.once('close', () => {
    const ms = performance.now() - t0, status = res.writableFinished ? `${Math.floor(res.statusCode / 100)}xx` : 'gone';
    count('requests', 1, { route: name, status });
    timing(`request_${name}`, ms);
    if (ms > SLOW_MS) log.warn('slow_request', { route: name, status, ms: Math.round(ms) });
  });
  const late = setTimeout(() => refuse(res, no(503), name), PATIENCE_MS);
  try {
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (!methods.includes(method)) throw no(405, undefined, { Allow: methods.join(', ') });
    if (method !== 'GET' && !fromOurSite(req)) throw no(403);
    if (limit && !(await limit(whoAsks()))) throw no(429, tooFast);
    let at;
    try { at = new URL(req.url, 'http://local').searchParams; } catch { throw no(400); }
    const got = check(fields, Object.fromEntries(Object.keys(fields.shape).map(k => [k, at.get(k)])));
    if (!got.ok) throw no(400, `“${got.where}” isn’t something this address understands.`);
    await handler({ req, res, q: got.data, param });
  } catch (e) {
    if (req.destroyed && !req.complete) return; // the visitor is gone
    refuse(res, e, name);
  } finally { clearTimeout(late); }
});

/** Are there too many lists or objects inside one another? Looked at before the text is read as JSON. */
export function tooDeep(text, most = DEEP) {
  let deep = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (quoted) { if (c === 92) i++; else if (c === 34) quoted = false; } else if (c === 34) quoted = true;
    else if (c === 123 || c === 91) { if (++deep > most) return true; } else if (c === 125 || c === 93) deep--;
  }
  return false;
}
async function textOf(req, max) {
  const cutOff = () => no(413, undefined, { Connection: 'close' });
  if (Number(req.headers['content-length']) > max + SPARE) throw cutOff();
  let given;
  try { given = req.body; } catch { throw no(400, 'That isn’t JSON.'); } // Vercel has read it already, and says only now that it's broken
  if (given !== undefined) {
    let text;
    try { text = typeof given === 'string' ? given : JSON.stringify(given); } catch { throw no(400); }
    if (Buffer.byteLength(text) > max) throw no(413);
    return text;
  }
  const parts = [];
  let size = 0;
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length;
    if (size > max + SPARE) throw cutOff();
    if (size <= max) parts.push(part); else parts.length = 0;
  }
  if (size > max) throw no(413);
  return Buffer.concat(parts).toString();
}
/** What somebody sent along, as JSON: at most `max` bytes, and only the fields in `shape`. */
export async function readBody(req, shape, max) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw no(415);
  const text = await textOf(req, max);
  if (tooDeep(text)) throw no(400);
  let value;
  try { value = JSON.parse(text || '{}'); } catch { throw no(400, 'That isn’t JSON.'); }
  const got = check(shape, value);
  if (!got.ok) throw no(400);
  return got.data;
}

const mayAsk = windowLimit(3000, 60 * 1000);
/** Every request to the always-on server, pages and pictures too: a wide limit that only a flood gets to. True when it was refused. */
export function flooded(req, res) {
  if (mayAsk(visitor(req))) return false;
  count('limited', 1, { limit: 'everything' });
  refuse(res, no(429));
  return true;
}

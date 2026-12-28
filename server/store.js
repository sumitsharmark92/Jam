// Storage. With REDIS_URL (or Vercel/Upstash KV_URL) rooms survive restarts and deploys, are shared
// between server copies, and libraries sync across devices. Without it, rooms live in memory only.
import crypto from 'node:crypto';
import Redis from 'ioredis';
import { config } from './config.js';
import { log, count, gauge, safely, timing } from './log.js';

export const enabled = !!config.redisUrl;
const ROOM_TTL = 30 * 24 * 3600;      // rooms last 30 days after the last activity, or until the owner ends them
const LIBRARY_TTL = 400 * 24 * 3600;  // a signed-in library is kept 400 days after its last use
const DAY = 24 * 3600;

// Storage that owes an answer for this long has stopped answering, even if the connection still looks fine: start a new one, and
// let rooms carry on from memory meanwhile. What was under way fails right then. (By itself ioredis would send it again later,
// long after we've given up on it: a claim on a room, for example, that nobody gives back.)
const PATIENCE = { socketTimeout: 2500, commandTimeout: 3000, maxRetriesPerRequest: 0 };

let client = null, backTimer = null;
const listeners = []; // connections that news from other copies arrives on
const backHandlers = [];
/** Runs fn after the connection to storage was lost and found again: other copies' news may have been missed. */
export const onBack = fn => backHandlers.push(fn);
function watch(c) {
  let lost = false;
  c.on('error', e => { count('redis_errors'); log.warn('redis', { message: e.message }); });
  c.on('close', () => { lost = true; c.down = true; });
  c.on('ready', () => {
    c.down = false;
    if (!lost) return;
    lost = false;
    clearTimeout(backTimer);
    backTimer = setTimeout(() => backHandlers.forEach(fn => safely('back', fn)()), 600); // both connections (commands and news) need a moment
  });
  return c;
}
export function redis() {
  if (!enabled) return null;
  client ||= watch(new Redis(config.redisUrl, { enableReadyCheck: true, lazyConnect: false, ...PATIENCE }));
  if (client.down) throw new Error('storage is out of reach'); // answer at once: rooms carry on from memory until it's back
  return client;
}
/** The two connections Socket.IO passes news between copies on: one to send, one to listen. News sent while storage is away is
 *  left out, not queued: once it's back, every copy tells everyone what they missed (see resync in rooms/lifecycle.js). */
export function news() {
  const send = redis(), listen = watch(send.duplicate({ commandTimeout: undefined, maxRetriesPerRequest: null })), publish = send.publish.bind(send);
  send.publish = async (...args) => { try { if (!send.down) return await publish(...args); } catch { /* it went away just now */ } count('news_lost'); };
  listeners.push(listen);
  return [send, listen];
}
gauge('storage_waiting', () => (client ? client.commandQueue.length + client.offlineQueue.length : 0)); // questions it hasn't answered yet
/** This copy is done with storage. What it was told last still gets there. */
export const close = () => Promise.allSettled([client, ...listeners].filter(Boolean).map(c => (c.down ? c.disconnect() : c.quit())));
/** True when storage takes what it's given (or isn't used). Just asking isn't enough: a full one still answers. For the readiness check. */
export async function healthy() {
  if (!enabled) return true;
  try { return (await redis().set(K.check, 1, 'EX', 60)) === 'OK'; } catch { return false; }
}

// {code} keeps a room's keys on one node if Redis ever runs as a cluster. jam4: rooms from older versions had another shape.
const K = {
  room: c => `jam4:{${c}}:room`, rev: c => `jam4:{${c}}:rev`, lock: c => `jam4:{${c}}:lock`, presence: c => `jam4:{${c}}:people`,
  died: c => `jam4:{${c}}:died`, reactions: (c, id) => `jam4:{${c}}:react:${id}`, tally: (c, k) => `jam4:{${c}}:tally:${k}`, taste: c => `jam4:{${c}}:taste`, over: c => `jam4:{${c}}:over`,
  push: w => `jam4:push:${w}`, met: w => `jam4:met:${w}`,
  covers: c => `jam4:{${c}}:covers`, copy: n => `jam4:copy:${n}`, unsaved: n => `jam4:unsaved:${n}`, heir: n => `jam4:unsaved:${n}:heir`, behind: 'jam4:unsaved', library: s => `jam4:lib:${s}`, public: 'jam4:public', secret: 'jam4:secret', check: 'jam4:check', limit: v => `jam4:limit:${v}`,
};

// ---------- limits that all copies keep together (see limits.js) ----------
// A token bucket in one number: the moment at which everything this visitor used is given back. Until then it's kept, not longer.
const SPEND = `
local t = redis.call('TIME')
local now, cost, cap, window = t[1] * 1000 + math.floor(t[2] / 1000), tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local back = math.max(now, tonumber(redis.call('GET', KEYS[1]) or '0')) + math.ceil(cost * window / cap)
if back - now > window + 1 then return 0 end
redis.call('SET', KEYS[1], string.format('%d', back), 'PX', back - now)
return 1`;
/** Takes `cost` of what this visitor may use: `cap` in `windowMs`. False when that's too much. */
export const spend = async (visitor, cost, cap, windowMs) => (await redis().eval(SPEND, 1, K.limit(visitor), String(cost), String(cap), String(windowMs))) === 1;

/** The secret all copies sign with: the first copy's one is kept, the others take it over. */
export async function sharedSecret(mine) {
  await redis().set(K.secret, mine, 'NX');
  return redis().get(K.secret);
}

// ---------- one change at a time, across every server copy ----------
const CLAIM_MS = 5000;  // a claim nobody released (its server died) ends by itself
const WAIT_MS = 4000;
const CLAIM = `
if redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2], 'NX') then return tonumber(redis.call('GET', KEYS[2]) or '0') end
return -1`;
let claims = 0;
/** Waits for this room's turn. Returns { token, rev }: rev says how new the saved room is. */
export async function claim(code) {
  const r = redis(), token = `${COPY}:${++claims}`, end = Date.now() + WAIT_MS;
  for (let pause = 3; ; pause = Math.min(25, pause * 1.6)) {
    const rev = Number(await r.eval(CLAIM, 2, K.lock(code), K.rev(code), token, CLAIM_MS));
    if (rev >= 0) return { token, rev };
    // Someone has held it far too long. Carrying on beats leaving people without an answer.
    if (Date.now() > end) { count('room_claim_timeouts'); return { token: '', rev: await remoteRev(code) }; }
    await new Promise(done => setTimeout(done, pause + Math.random() * pause));
  }
}
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[1]) end`;
export const release = async (code, token) => redis().eval(RELEASE, 1, K.lock(code), token);

// Saves only what's newer than the saved room, then ends the claim, in one step. A room that was ended is never saved again.
const SAVE = `
local cur = tonumber(redis.call('GET', KEYS[2]) or '0')
local ok = 0
if redis.call('EXISTS', KEYS[4]) == 1 then ok = -1
elseif cur < tonumber(ARGV[2]) then
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
  redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
  ok = 1
end
if redis.call('GET', KEYS[3]) == ARGV[4] then redis.call('DEL', KEYS[3]) end
return ok`;
/** Answers false when the room was ended: somebody did that on another copy, and we haven't heard. */
export async function saveRoom(snapshot, token = '') {
  const r = redis(), { code } = snapshot;
  if (!r) return true;
  const saved = await r.eval(SAVE, 4, K.room(code), K.rev(code), K.lock(code), K.over(code), JSON.stringify(snapshot), String(snapshot.rev), String(ROOM_TTL), token || '-');
  if (saved < 0) return false;
  if (!saved) { count('stale_saves'); return true; }
  if (snapshot.settings?.public) await r.zadd(K.public, Date.now(), code);
  else await r.zrem(K.public, code);
  return true;
}
export async function loadRoom(code) {
  if (ended.has(code)) return null; // storage may not know yet
  const raw = await redis()?.get(K.room(code));
  return raw ? JSON.parse(raw) : null;
}
export async function remoteRev(code) {
  return Number(await redis()?.get(K.rev(code))) || 0;
}
// When the room is gone, the copy with the newest version must be the one that saves it again. The number next to it says how new
// that is. Did it go as well? Then every copy puts its own there if it's higher, and the others have a round to do the same. And
// if whoever has the newest doesn't save it, that copy is gone too, and so is its number a little later.
const IN_USE = `
redis.call('TOUCH', KEYS[3], KEYS[4])
local newest, ours = tonumber(redis.call('GET', KEYS[2]) or '0'), tonumber(ARGV[1])
if redis.call('TOUCH', KEYS[1]) == 1 then return newest > 0 and 1 or 0 end
if newest == ours then return 0 end
if newest < ours then redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[2])
elseif redis.call('TTL', KEYS[2]) > tonumber(ARGV[2]) then redis.call('EXPIRE', KEYS[2], ARGV[2]) end
return 1`;
/** Marks a room as in use, every round: storage that is full lets go of what nobody used for longest. False when it dropped this
 *  room all the same, and this copy should save it again. */
export const inUse = async (code, rev) => (await redis().eval(IN_USE, 4, K.room(code), K.rev(code), K.covers(code), K.taste(code), String(rev), String(Math.ceil(DEAD_MS / 1000)))) === 1;
// A room that was ended is over for good: neither an old party link nor a copy that missed the news may bring it back.
const ended = new Set(), overdue = new Set(); // (overdue: storage doesn't know yet)
export const noteEnded = code => { ended.add(code); if (ended.size > 5000) ended.delete(ended.values().next().value); };
export const wasEnded = async code => ended.has(code) || !!await redis()?.exists(K.over(code));
/** If storage can't be told now, it's told as soon as it can be (see beat). */
export async function deleteRoom(code) {
  noteEnded(code);
  if (!enabled) return;
  overdue.add(code);
  const r = redis(), all = [K.room, K.rev, K.presence, K.died, K.taste, K.covers].map(key => key(code));
  await r.del(...all); // makes place for the next line, if storage is full
  await r.multi().set(K.over(code), 1, 'EX', 60 * DAY).del(...all).zrem(K.public, code).exec(); // (another copy may have saved it just now)
  overdue.delete(code);
}
/** Is this code taken, or was it lately? */
export async function roomExists(code) {
  return (await redis()?.exists(K.room(code), K.over(code))) > 0;
}

// ---------- covers of songs from people's own phones (see rooms/covers.js) ----------
const COVERS_TTL = 3 * DAY; // counted from the last time somebody added or fetched one. Those songs need their owner's phone anyway
// Adds what isn't there yet, as long as the room's pictures fit in ARGV[1] characters. The field # holds their size.
const PUT_COVERS = `
local size, ok = tonumber(redis.call('HGET', KEYS[1], '#') or '0'), 1
for i = 3, #ARGV, 2 do
  if redis.call('HEXISTS', KEYS[1], ARGV[i]) == 0 then
    if size + #ARGV[i + 1] > tonumber(ARGV[1]) then ok = 0 break end
    redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1])
    size = size + #ARGV[i + 1]
  end
end
redis.call('HSET', KEYS[1], '#', size)
redis.call('EXPIRE', KEYS[1], ARGV[2])
return ok`;
export const putCovers = async (code, list, most) => (await redis().eval(PUT_COVERS, 1, K.covers(code), String(most), String(COVERS_TTL), ...list.flat())) === 1;
const DROP_COVERS = `
local keep, size = {}, 0
for i = 1, #ARGV do keep[ARGV[i]] = true end
for _, name in ipairs(redis.call('HKEYS', KEYS[1])) do
  if keep[name] then size = size + redis.call('HSTRLEN', KEYS[1], name) elseif name ~= '#' then redis.call('HDEL', KEYS[1], name) end
end
redis.call('HSET', KEYS[1], '#', size)`;
export const dropCovers = (code, keep) => redis().eval(DROP_COVERS, 1, K.covers(code), ...keep);
export async function getCovers(code, names) {
  const [[, found]] = await redis().multi().hmget(K.covers(code), ...names).expire(K.covers(code), COVERS_TTL).exec();
  return found;
}

// ---------- which server copies are running ----------
// Each copy leaves a sign of life every 15 seconds (three missed ones mean it's gone). If one dies, the people it was holding stop counting.
const COPY = crypto.randomBytes(6).toString('hex');
const BEAT_MS = config.beatMs, DEAD_MS = 3 * BEAT_MS;
let beatAt = 0, beatTimer = null;
export async function beat() {
  beatAt = Date.now();
  for (const c of listeners) if (!c.down) c.ping().catch(() => {}); // they only listen, so they wouldn't notice that nothing can come any more
  const t0 = performance.now();
  await redis().set(K.copy(COPY), String(beatAt), 'EX', DAY);
  timing('storage', performance.now() - t0);
  for (const code of overdue) await deleteRoom(code).catch(() => {});
}
export function startBeating() {
  if (!enabled || beatTimer) return;
  beat().catch(() => {});
  beatTimer = setInterval(() => beat().catch(() => {}), BEAT_MS);
  beatTimer.unref?.();
}
/** This copy is stopping: the others can count its people out right away. */
export async function stopBeating() {
  if (!enabled) return;
  clearInterval(beatTimer);
  await redis().set(K.copy(COPY), String(-Date.now()), 'EX', DAY).catch(() => {});
}
const seen = new Map(); // copy → { at: its last sign of life (below 0: it said goodbye), missing: since when there's none at all, checked }
async function copyStates(names) {
  const now = Date.now(), runs = c => c?.at >= 0 && now - Math.max(c.at, c.missing) < DEAD_MS;
  const old = names.filter(n => n !== COPY && (now - (seen.get(n)?.checked || 0) > 2000 || !runs(seen.get(n)))); // "gone" is always checked again
  // No sign at all doesn't say that a copy is gone: storage that was full may have dropped it. If it still runs, a new one comes soon.
  if (old.length) (await redis().mget(old.map(K.copy))).forEach((v, i) => { const was = seen.get(old[i]); seen.set(old[i], v === null ? { at: was?.at || 0, missing: was?.missing || now, checked: now } : { at: Number(v), missing: 0, checked: now }); });
  if (seen.size > 500) for (const [n, c] of seen) if (now - c.checked > 60000) seen.delete(n);
  return new Map(names.map(n => [n, n === COPY ? { alive: true, at: now } : { alive: runs(seen.get(n)), at: Math.abs(seen.get(n).at) }]));
}

// ---------- what the database doesn't have yet (see saving.js) ----------
// Every copy keeps its list here as well, exactly as it has it in memory. When a copy dies, another one finds the list and finishes the job.
const UNSAVED_TTL = 7 * DAY;
let writing = Promise.resolve();
/** Writes entries down, and takes out those that are saved. Nobody has to wait for this, except whoever wants to be sure: see written(). */
export function keepUnsaved(entries, done = []) {
  if (!enabled || (!Object.keys(entries).length && !done.length)) return;
  try {
    const m = redis().multi(), key = K.unsaved(COPY);
    if (done.length) m.hdel(key, ...done);
    if (Object.keys(entries).length) m.hset(key, entries).expire(key, UNSAVED_TTL).sadd(K.behind, COPY);
    const now = m.exec().catch(e => { count('unsaved_not_written'); log.warn('unsaved', { message: e.message }); });
    writing = Promise.all([writing, now]).then(() => {});
  } catch { count('unsaved_not_written'); } // storage is out of reach: they're still in memory, and written down once it's back
}
/** Resolves once everything so far is written down (or can't be). */
export const written = () => writing;
/** The lists of copies that are gone: [{ name, at: when it was last alive, entries }]. Only one copy at a time gets each of them. */
export async function leftBehind() {
  if (!enabled || client?.down) return [];
  const r = redis(), names = (await r.smembers(K.behind)).filter(n => n !== COPY), states = await copyStates(names), found = [];
  for (const name of names) {
    const { alive, at } = states.get(name);
    if (!alive && await r.set(K.heir(name), COPY, 'EX', 60, 'NX')) found.push({ name, at, entries: await r.hgetall(K.unsaved(name)) });
  }
  return found;
}
export const forgetUnsaved = async (name = COPY) => { if (enabled) await redis().multi().del(K.unsaved(name)).srem(K.behind, name).exec(); };

// ---------- presence: who is in a room, across every server copy ----------
export async function setPresence(code, user) {
  const r = redis();
  if (!r) return;
  if (Date.now() - beatAt > BEAT_MS) await beat();
  await r.multi().hset(K.presence(code), user.id, JSON.stringify({ ...user, copy: COPY, seen: Date.now() })).expire(K.presence(code), DAY).exec();
}
export async function removePresence(code, socketId) {
  await redis()?.hdel(K.presence(code), socketId);
}
export async function getPresence(code) {
  const r = redis();
  if (!r) return null;
  const users = Object.entries(await r.hgetall(K.presence(code))).map(([id, json]) => { try { return JSON.parse(json); } catch { return { id, copy: '' }; } });
  const copies = await copyStates([...new Set(users.map(u => u.copy))]);
  const here = [], gone = [];
  let died = 0;
  for (const u of users) {
    const c = copies.get(u.copy);
    if (c?.alive) here.push(u); else { gone.push(u.id); died = Math.max(died, c?.at || u.seen || 0); }
  }
  if (gone.length) r.multi().hdel(K.presence(code), ...gone).set(K.died(code), String(died), 'EX', DAY).exec().catch(() => {});
  return here.filter(u => !u.screen); // (a phone that shares its screen isn't a person: see rooms/screen.js)
}
/** The app that shares a screen in this room, as long as the server copy that has its connection is running. */
export async function getScreen(code, id) {
  const u = JSON.parse(await redis()?.hget(K.presence(code), id) || 'null');
  return u && (await copyStates([u.copy])).get(u.copy).alive ? u : null;
}
/** When the server copy holding this room's last people died, or 0. */
export async function diedAt(code) {
  return Number(await redis()?.get(K.died(code))) || 0;
}

// ---------- small shared counts, too frequent to save with the room ----------
/** Adds one reaction and returns the total for this song. null without storage. */
export async function addReaction(code, id, emoji) {
  const r = redis();
  if (!r) return null;
  const [[, n]] = await r.multi().hincrby(K.reactions(code, id), emoji, 1).expire(K.reactions(code, id), DAY).exec();
  return n;
}
export async function reactions(code, id) {
  const all = await redis()?.hgetall(K.reactions(code, id));
  return all ? Object.fromEntries(Object.entries(all).map(([e, n]) => [e, Number(n)])) : null;
}
/** Notes that `who` said something (like "this song won't play") and returns how many people have. null without storage. */
export async function tally(code, key, who) {
  const r = redis();
  if (!r) return null;
  const res = await r.multi().sadd(K.tally(code, key), who).expire(K.tally(code, key), 3600).scard(K.tally(code, key)).exec();
  return res[2][1];
}

// ---------- notifications: whose browser may be called, and who a host has met in their rooms ----------
const CALL_TTL = 90 * DAY, MET_MOST = 200, here = { push: new Map(), met: new Map() }; // (without storage: in memory,
const capped = map => { if (map.size > 5000) map.delete(map.keys().next().value); };  // and not without end)
export async function setPush(who, x) {
  const r = redis();
  if (!r) { here.push.delete(who); if (x) here.push.set(who, x); return capped(here.push); }
  if (x) await r.set(K.push(who), JSON.stringify(x), 'EX', CALL_TTL); else await r.del(K.push(who));
}
export async function getPush(who) {
  const r = redis();
  if (!r) return here.push.get(who) || null;
  const x = await r.get(K.push(who));
  return x ? JSON.parse(x) : null;
}
export async function addMet(host, who, x) {
  const r = redis();
  if (!r) { const all = here.met.get(host) || new Map(); all.delete(who); all.set(who, x); if (all.size > MET_MOST) all.delete(all.keys().next().value); here.met.set(host, all); return capped(here.met); }
  await r.multi().hset(K.met(host), who, JSON.stringify(x)).expire(K.met(host), CALL_TTL).exec();
  if (await r.hlen(K.met(host)) > MET_MOST) { const old = Object.entries(await getMet(host)).sort((a, b) => a[1].at - b[1].at).slice(0, 40).map(e => e[0]); if (old.length) await r.hdel(K.met(host), ...old); }
}
export async function dropMet(host) { here.met.delete(host); await redis()?.del(K.met(host)); }
/** Somebody wants to be forgotten: also by the hosts they've visited. */
export async function unmeet(host, who) { here.met.get(host)?.delete(who); await redis()?.hdel(K.met(host), who); }
export async function getMet(host) {
  const r = redis();
  if (!r) return Object.fromEntries(here.met.get(host) || []);
  return Object.fromEntries(Object.entries(await r.hgetall(K.met(host))).map(([k, v]) => [k, JSON.parse(v)]));
}

/** The likes people added to a room, by public id. null without storage. */
export async function setTaste(code, pid, songs) {
  const r = redis();
  if (!r) return;
  if (songs) await r.multi().hset(K.taste(code), pid, JSON.stringify(songs)).expire(K.taste(code), DAY).exec();
  else await r.hdel(K.taste(code), pid);
}
export async function tastes(code) {
  const all = await redis()?.hgetall(K.taste(code));
  return all ? new Map(Object.entries(all).map(([pid, json]) => { try { return [pid, JSON.parse(json)]; } catch { return [pid, []]; } })) : null;
}

// ---------- public rooms ("Live rooms") ----------
export async function publicRooms(limit = 12) {
  const r = redis();
  if (!r) return null;
  const codes = await r.zrevrangebyscore(K.public, '+inf', Date.now() - 6 * 3600 * 1000, 'LIMIT', 0, limit);
  const list = await Promise.all(codes.map(async code => {
    const [room, people] = await Promise.all([loadRoom(code), getPresence(code)]);
    return room ? { room, people: new Set(people.map(u => u.clientId)).size } : null;
  }));
  return list.filter(x => x && x.people > 0);
}

// ---------- libraries of signed-in people (liked songs, playlists, history) ----------
export async function getLibrary(sub) {
  const raw = await redis()?.get(K.library(sub));
  return raw ? JSON.parse(raw) : null;
}
export async function setLibrary(sub, lib) {
  await redis()?.set(K.library(sub), JSON.stringify(lib), 'EX', LIBRARY_TTL);
}
export async function deleteLibrary(sub) {
  await redis()?.del(K.library(sub));
}

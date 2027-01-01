// Calling people back: whoever started a room can send a notification to those who were in their rooms before. It reaches only
// people who asked for such calls themselves, not too often, and never from somebody they've blocked.
import crypto from 'node:crypto';
import { bucket, mayKeep, sharedLimit } from '../limits.js';
import * as store from '../store.js';
import * as push from '../push.js';
import { allUsers, canControl, gameOn } from './model.js';
import { guestKey } from './lifecycle.js';

const MOST = 60, BROWSERS = 4;
/** Another name for the same person, that tells nobody their real one. */
const nick = (host, who) => crypto.createHash('sha256').update(`${host}|${who}|call`).digest('base64url').slice(0, 14);
const mayCall = sharedLimit('call', 3, 10 * 60 * 1000), mayDisturb = sharedLimit('disturb', 1, 30 * 60 * 1000); // a host: three times in ten minutes. One person, by the same host: once in half an hour

/** Somebody comes into a room: its owner may call them another time. */
export function met(room, user) {
  const owner = room.ownerClientId, who = user.clientId;
  if (!push.enabled() || !owner || owner === who) return;
  store.addMet(owner, who, { name: user.name, face: user.face || '', at: Date.now() }).catch(() => {});
}

export function register(on, socket, ctx) {
  const me = u => u.clientId, changes = bucket(10, 1 / 30);
  // This browser may show calls (or no longer). Sent again on every visit, because addresses change.
  socket.on('call:me', async (p, cb) => {
    const reply = ctx.ack(cb), sub = push.readSubscription(p.sub), who = socket.data.account ? `a:${socket.data.account.id}` : ctx.me()?.clientId || guestKey({}, p);
    if (!push.enabled() || !who || changes()) return reply({ ok: false });
    const had = await store.getPush(who).catch(() => null) || { subs: [] };
    if (p.on === false) {
      const left = had.subs.filter(s => s.endpoint !== p.endpoint);
      await store.setPush(who, left.length ? { ...had, subs: left } : null);
      return reply({ ok: true });
    }
    if (!sub) return reply({ ok: false, error: 'This browser can’t receive notifications.' });
    if (!await mayKeep(20000)) return reply({ ok: false, error: 'Too many tries. Wait an hour and try again.' }); // (more than it takes: 300 browsers an hour from one address)
    await store.setPush(who, { subs: [sub, ...had.subs.filter(s => s.endpoint !== sub.endpoint)].slice(0, BROWSERS), blocks: socket.data.blocks || had.blocks || [] });
    reply({ ok: true });
  });

  const people = async (r, user) => {
    const host = me(user), all = await store.getMet(host).catch(() => ({})), here = new Set((await allUsers(r)).map(me));
    const list = Object.entries(all).filter(([who]) => !here.has(who)).sort((a, b) => b[1].at - a[1].at).slice(0, MOST);
    return Promise.all(list.map(async ([who, x]) => ({ who, id: nick(host, who), ...x, to: await store.getPush(who).catch(() => null) })));
  };
  const mine = (r, user) => push.enabled() && canControl(r, user.clientId);
  on('call:list', async (r, p, reply, user) => {
    if (!mine(r, user)) return reply({ ok: true, people: [] });
    reply({ ok: true, people: (await people(r, user)).map(x => ({ id: x.id, name: x.name, face: x.face, at: x.at, can: !!x.to && !x.to.blocks?.includes((user.user || '').toLowerCase()) })) });
  }, { own: true });
  on('call:ring', async (r, p, reply, user) => {
    if (!mine(r, user)) return reply({ ok: false, error: 'Only the host or a co-host can call people.' });
    const want = p.to ? new Set(p.to) : null, host = me(user);
    const list = (await people(r, user)).filter(x => x.to && (!want || want.has(x.id)) && !x.to.blocks?.includes((user.user || '').toLowerCase()));
    if (!list.length) return reply({ ok: false, error: 'Nobody there has turned calls on yet.' });
    if (!await mayCall(host)) return reply({ ok: false, error: 'You’ve just called. Give them ten minutes.' });
    // What's on is the reason to come. (While songs are being guessed, the note must not give one away.)
    const song = gameOn(r) ? null : r.media || r.queue[0];
    const note = { title: song ? `${user.name} is playing` : `${user.name} is jamming`, body: song ? song.title : r.name, url: `/?room=${r.code}`, tag: `call-${r.code}` };
    let sent = 0, rest = 0;
    const ring = async x => {
      if (!await mayDisturb(`${host}|${x.who}`)) { rest++; return; }
      const got = await Promise.all(x.to.subs.map(s => push.push(s, note)));
      if (got.includes('sent')) sent++;
      if (got.includes('gone')) { const left = x.to.subs.filter((_, i) => got[i] !== 'gone'); await store.setPush(x.who, left.length ? { ...x.to, subs: left } : null).catch(() => {}); }
    };
    for (let i = 0; i < list.length; i += 15) await Promise.all(list.slice(i, i + 15).map(ring)); // not everybody at the same moment
    reply(sent || rest ? { ok: true, sent, rest } : { ok: false, error: 'The call didn’t get through. Try again in a minute.' });
  }, { own: true });
}

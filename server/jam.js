// OneMeet's realtime server. Every feature lives in server/rooms/; this file connects them to Socket.IO.
// Used by the Vercel Function (api/socket-io.js) and by the always-on server (jamroom-server.js).
import * as store from './store.js';
import { config } from './config.js';
import { shareSecret, signInWithGoogle } from './auth.js';
import { accountsOn, letIn, signIn } from './accounts.js';
import { saveNow, startSaving } from './saving.js';
import { bucket, sharedLimit } from './limits.js';
import { lookAfter } from './lines.js';
import { read } from './messages.js';
import { asking, connections, newRef, visitor } from './visitors.js';
import { log, count, gauge, safely, timing } from './log.js';
import { rooms, net, hooks, can, canControl, PERM_ERRORS, exclusive, forget, gameOn, refresh } from './rooms/model.js';
import { arm } from './rooms/playback.js';
import { ensureClock } from './rooms/game.js';
import * as lifecycle from './rooms/lifecycle.js';
import * as playback from './rooms/playback.js';
import * as queue from './rooms/queue.js';
import * as covers from './rooms/covers.js';
import * as chat from './rooms/chat.js';
import * as people from './rooms/people.js';
import * as game from './rooms/game.js';
import * as share from './rooms/share.js';
import * as screen from './rooms/screen.js';
import * as taste from './rooms/taste.js';
import * as plan from './rooms/plan.js';
import * as loudMode from './rooms/loud.js';
import * as show from './rooms/show.js';
import * as call from './rooms/call.js';
import * as reels from './rooms/reels.js';
import * as floor from './rooms/floor.js';
import * as safety from './rooms/safety.js';
import * as mydata from './rooms/mydata.js';
import * as friends from './friends.js';

// Add a feature: give it a register(on, socket, ctx) function and list it here.
const FEATURES = [lifecycle, playback, queue, covers, chat, people, game, share, screen, taste, plan, loudMode, show, call, reels, floor, safety, friends, mydata];

hooks.changed = room => { if (room.users.size) { arm(room); ensureClock(room); plan.armPlan(room); } };
hooks.saved = room => { if (store.enabled) net.io.serverSideEmit('room:changed', room.code); };
hooks.together = room => lifecycle.makeUp(room);
hooks.over = room => lifecycle.sendHome(room);
gauge('connections_open', connections);
gauge('rooms', () => rooms.size);
gauge('people', () => [...rooms.values()].reduce((n, r) => n + r.users.size, 0));

const allowSignIn = sharedLimit('sign_in', 120, 60 * 1000);
/** What isn't a message but news from Socket.IO itself. */
const NEWS = new Set(['disconnect', 'disconnecting']);
const UNREADABLE = { ok: false, reason: 'unreadable', final: true, error: 'That didn’t arrive the way it should. Refresh the page and try again.' };

export function attachJam(io) {
  net.io = io;
  if (io.engine) lookAfter(io.engine); // (in a jam without internet there's none)
  letIn(io);
  startSaving({ rooms: () => rooms.values(), closed: ids => safety.closed(ids).catch(e => log.error('closed', e)), removed: ids => safety.removed(ids).catch(e => log.error('removed', e)), gone: ids => safety.gone(ids).catch(e => log.error('gone', e)) });
  store.startBeating();
  store.onBack(() => shareSecret().then(() => lifecycle.resync()));
  // Another copy changed what's playing (or the game): load it now, so this copy's timers are right even if that copy dies.
  io.on('room:changed', safely('news', code => { const r = rooms.get(code); if (r?.users.size) setTimeout(() => refresh(r).catch(() => {}), 20); }));
  io.on('room:ended', safely('news', code => { store.noteEnded(code); const r = rooms.get(code); if (r) forget(r); }));
  setInterval(lifecycle.sweep, config.beatMs).unref?.();
  io.on('connection', socket => {
    count('connections');
    const ctx = {
      ip: visitor(socket.handshake), ack: cb => (typeof cb === 'function' ? cb : () => {}),
      room: () => rooms.get(socket.data.room), me: () => ctx.room()?.users.get(socket.id), allowJoin: () => lifecycle.allowJoin(ctx.ip),
    };
    socket.emit('hello', { version: config.version, accounts: accountsOn, user: socket.data.account?.username || null, push: config.pushPrivate ? config.pushPublic : '' });

    // The one door for everything a browser sends. Floods are ignored. What isn't in messages.js, or doesn't fit, goes no further.
    // And a mistake in one handler never stops the server for everyone.
    const listen = socket.on.bind(socket), flood = bucket(1500, 150);
    let told = false;
    socket.on = (event, fn) => {
      const run = (...args) => asking.run({ who: ctx.ip, ref: newRef() }, async () => { try { await fn(...args); } catch (e) { log.error(event, e); count('action_errors'); } });
      return listen(event, NEWS.has(event) ? run : (...args) => {
        if (flood()) return;
        const { ok, data, where, answer } = read(event, args), reply = ctx.ack(answer);
        if (socket.data.screen && !screen.SCREEN_EVENTS.has(event)) return reply({ ok: false }); // the app shows a screen, and nothing else
        if (ok) return run(data, answer);
        count('unreadable');
        if (!told) { told = true; log.info('unreadable', { event, where }); } // which field, never what was in it. Once for each connection
        reply(UNREADABLE);
      });
    };

    const presses = bucket(80 * config.limitScale, 10 * config.limitScale); // every action is news for the whole room, and nobody presses buttons faster
    /** A room action: takes the room's turn with its newest state, checks who's asking, runs the handler, answers once.
     *  `control`: only for hosts. `perm`: for whoever has this permission in the room (see PERMS in rooms/model.js).
     *  `own`: the handler looks something up first, and calls exclusive() itself when it's ready to change the room. */
    const on = (event, handler, { control = false, perm = '', noGame = false, own = false } = {}) => socket.on(event, async (p, cb) => {
      const t0 = performance.now();
      if (presses()) { count('actions_refused'); return ctx.ack(cb)({ ok: false, error: 'That was very fast. Wait a few seconds and try again.' }); }
      let answer = { ok: false };
      const reply = a => { answer = a; }; // sent at the end: once you have an answer, the change is saved
      const gone = { ok: false, reason: 'no_room', error: 'You’re not in a room any more. Refresh the page.' };
      try {
        const r = ctx.room();
        if (!r || !ctx.me()) { answer = gone; return; }
        const run = async () => {
          const user = ctx.me();
          if (!user) return reply(gone); // removed a moment ago, maybe by a host on another copy
          if (control && !canControl(r, user.clientId)) return reply({ ok: false, error: 'Only the host or a co-host can do that.' });
          if (perm && !can(r, user.clientId, perm)) return reply({ ok: false, error: PERM_ERRORS[perm] });
          if (noGame && gameOn(r)) return reply({ ok: false, error: 'A game is running. End it first.' });
          await handler(r, p, reply, user);
        };
        await (own ? refresh(r).then(run) : exclusive(r, run));
      } catch (e) {
        log.error(event, e);
        count('action_errors');
        answer = { ok: false, error: 'Something went wrong. Try again.', ref: asking.getStore()?.ref };
      } finally { ctx.ack(cb)(answer); count('actions'); timing('action', performance.now() - t0); }
    });

    // Clock sync, and a sign of life for people counts across server copies.
    socket.on('time:ping', (p, cb) => {
      ctx.ack(cb)(Date.now());
      const r = ctx.room(), u = ctx.me();
      if (r && u && store.enabled && Date.now() - (u.noted || 0) > 60000) { u.noted = Date.now(); store.setPresence(r.code, u).catch(() => {}); }
    });
    socket.on('auth:google', async (p, cb) => {
      if (!await allowSignIn(ctx.ip)) return ctx.ack(cb)({ ok: false, error: 'Too many tries. Wait a minute and try again.' });
      try {
        const { session, profile } = await signInWithGoogle(p.credential);
        ctx.ack(cb)({ ok: true, session, profile: { name: profile.name, photo: profile.photo } });
      } catch (e) { ctx.ack(cb)({ ok: false, error: e.message }); }
    });

    // Signing in or out while already connected.
    socket.on('account:in', async (p, cb) => ctx.ack(cb)(await allowSignIn(ctx.ip) ? await signIn(socket, p.token) : { ok: false, reason: 'slow_down', error: 'Too many tries. Wait a minute and try again.' }));
    socket.on('account:out', async (p, cb) => { await lifecycle.leaveRoom(socket); socket.data.account = null; ctx.ack(cb)({ ok: true }); });

    for (const f of FEATURES) f.register(on, socket, ctx);
    socket.on('disconnect', () => { count('disconnects'); if (!net.closing) lifecycle.dropped(socket).catch(e => log.error('leave', e)); });
  });
}
/** This copy is stopping (a deploy or restart). Its people aren't leaving, they're about to reconnect: no goodbyes. */
export async function stopping() {
  net.closing = true;
  await Promise.all([store.stopBeating(), saveNow()]);
}
export const roomPreview = lifecycle.preview;

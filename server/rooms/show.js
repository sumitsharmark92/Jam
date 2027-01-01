// A radio show: the host talks between the songs and everyone hears it, without joining anything.
// Listeners ask to speak; a host lets up to three of them on air. The voices go straight from browser to browser
// (see share.js, rtc:signal). The server only keeps who is on air and who is waiting.
import { canControl, gameOn, net, touch } from './model.js';
import { playNext } from './playback.js';
import { waiting } from './plan.js';
import { broadcast, systemMsg } from './state.js';

const MAX_AIR = 4, MAX_ASKS = 30;

/** What browsers see. People who have left don't count. */
export function publicShow(room, users) {
  if (!room.show) return null;
  const here = new Set(users.map(u => u.id));
  return { air: room.show.air.filter(id => here.has(id)), asks: room.show.asks.filter(id => here.has(id)) };
}
/** Someone's connection is gone, or came back as a new one. An empty studio ends the show. */
export function swapSpeaker(room, from, to = null) {
  const { show } = room;
  if (!show) return;
  for (const k of ['air', 'asks', 'invited']) show[k] = to ? show[k].map(id => (id === from ? to : id)) : show[k].filter(id => id !== from);
  if (!show.air.length) room.show = null;
}

export function register(on, socket) {
  const news = r => { touch(r); broadcast(r, 'show', 'meta'); };
  const muted = (r, user) => r.muted.includes(user.clientId);

  on('show:start', async (r, p, reply, user) => {
    if (r.show && !r.show.air.includes(socket.id) && r.show.air.length >= MAX_AIR) return reply({ ok: false, error: `The studio is full (${MAX_AIR} people).` });
    if (!r.show) { r.show = { air: [], asks: [], invited: [] }; systemMsg(r, `${user.name} is on air`, 'show'); }
    if (!r.show.air.includes(socket.id)) r.show.air.push(socket.id);
    news(r);
    reply({ ok: true });
  }, { control: true });
  on('show:end', async (r, p, reply, user) => {
    if (r.show) {
      r.show = null;
      systemMsg(r, `${user.name} ended the show`);
      news(r);
      if (!r.media && r.queue.length && !gameOn(r) && !waiting(r)) playNext(r); // a song that came with a friend meanwhile
    }
    reply({ ok: true });
  }, { control: true });

  // A listener's hand, up or down.
  on('show:ask', async (r, p, reply, user) => {
    if (!r.show) return reply({ ok: false, error: 'Nobody is on air right now.' });
    if (muted(r, user)) return reply({ ok: false, error: 'The host muted you in this room.' });
    r.show.asks = r.show.asks.filter(id => id !== socket.id);
    if (p.on !== false && !r.show.air.includes(socket.id)) {
      if (r.show.asks.length >= MAX_ASKS) return reply({ ok: false, error: 'A lot of people are waiting. Try again later.' });
      r.show.asks.push(socket.id);
    }
    news(r);
    reply({ ok: true });
  });
  // Hosts: you're on, or that's it for now. Their microphone opens only when they say so themselves.
  on('show:air', async (r, p, reply, user) => {
    if (!r.show) return reply({ ok: false });
    r.show.asks = r.show.asks.filter(id => id !== p.id);
    r.show.invited = r.show.invited.filter(id => id !== p.id);
    if (p.on === false) {
      const was = r.show.air.includes(p.id);
      swapSpeaker(r, p.id);
      if (was) net.io.to(p.id).emit('show:off', { by: user.name });
    } else if (r.show.air.length + r.show.invited.length >= MAX_AIR) return reply({ ok: false, error: `The studio is full (${MAX_AIR} people). Take someone off air first.` });
    else { r.show.invited.push(p.id); net.io.to(p.id).emit('show:invited', { by: user.name }); }
    news(r);
    reply({ ok: true });
  }, { control: true });
  on('show:join', async (r, p, reply, user) => {
    if (!r.show?.invited.includes(socket.id) && !(r.show && canControl(r, user.clientId))) return reply({ ok: false, error: 'Ask the host first.' });
    if (muted(r, user)) return reply({ ok: false, error: 'The host muted you in this room.' });
    r.show.invited = r.show.invited.filter(id => id !== socket.id);
    r.show.asks = r.show.asks.filter(id => id !== socket.id);
    if (!r.show.air.includes(socket.id)) r.show.air.push(socket.id);
    systemMsg(r, `${user.name} is on air`, 'show');
    news(r);
    reply({ ok: true });
  });
  on('show:leave', async (r, p, reply) => { swapSpeaker(r, socket.id); news(r); reply({ ok: true }); });
}

// People: roles, muting, removing, bans, and what everyone is doing (listening, in their pocket, stopped).
import { makePass } from '../auth.js';
import { publicId } from '../text.js';
import * as store from '../store.js';
import { net, allUsers, canControl, loud, moment, refresh, roleOf, touch } from './model.js';
import { broadcast, systemMsg } from './state.js';
import { swapSpeaker } from './show.js';
import { takeScreenAlong } from './screen.js';
import * as saving from '../saving.js';

// listening: sound on, app open. pocket: sound on, phone locked or in another app.
// stopped: paused just for themselves. remote: controls only, no sound here. away: not listening.
export const STATUSES = ['listening', 'pocket', 'stopped', 'muted', 'remote', 'away', 'missing', 'failed']; // missing: the song isn't on their phone. failed: it can't play there

export function register(on, socket, { room, me }) {
  const find = async (r, id) => (await allUsers(r)).find(u => u.id === id);

  on('user:role', async (r, p, reply, user) => {
    if (!['owner', 'host'].includes(roleOf(r, user.clientId))) return reply({ ok: false, error: 'Only the host can change roles.' });
    const target = await find(r, p.id);
    if (!target) return reply({ ok: false, error: 'That person has left.' });
    if (target.clientId === r.ownerClientId && p.role !== 'host') return reply({ ok: false, error: 'The room owner always keeps control.' });
    if (p.role === 'host') {
      r.hostClientId = target.clientId; r.hostName = target.name;
      r.coHosts = r.coHosts.filter(c => c !== target.clientId);
      systemMsg(r, `${target.name} is now the host`);
    } else if (p.role === 'cohost') {
      if (!r.coHosts.includes(target.clientId)) r.coHosts.push(target.clientId);
      systemMsg(r, `${user.name} made ${target.name} a co-host`);
    } else {
      r.coHosts = r.coHosts.filter(c => c !== target.clientId);
      if (r.hostClientId === target.clientId) { r.hostClientId = user.clientId; r.hostName = user.name; }
    }
    touch(r); broadcast(r, 'users', 'people', 'meta');
    for (const u of await allUsers(r)) if (u.id === target.id || u.id === socket.id) net.io.to(u.id).emit('pass', { code: r.code, pass: makePass(r.code, u.clientId, roleOf(r, u.clientId)) });
    reply({ ok: true });
  }, { control: true });

  on('user:mute', async (r, p, reply, user) => {
    const target = await find(r, p.id);
    if (!target || canControl(r, target.clientId)) return reply({ ok: false, error: 'You can’t mute that person.' });
    const muted = r.muted.includes(target.clientId);
    r.muted = muted ? r.muted.filter(c => c !== target.clientId) : [...r.muted, target.clientId];
    if (!muted && r.show?.air.includes(target.id)) { swapSpeaker(r, target.id); net.io.to(target.id).emit('show:off', { by: user.name }); }
    if (!muted && r.voice.includes(target.id)) { r.voice = r.voice.filter(id => id !== target.id); net.io.to(target.id).emit('voice:kicked'); }
    systemMsg(r, muted ? `${target.name} can chat again` : `${user.name} muted ${target.name}`);
    touch(r); broadcast(r, 'users', 'people', 'meta');
    reply({ ok: true, muted: !muted });
  }, { control: true });

  on('user:kick', async (r, p, reply, user) => {
    const target = await find(r, p.id);
    if (!target || canControl(r, target.clientId)) return reply({ ok: false, error: 'You can’t remove that person.' });
    if (!r.bans.includes(target.clientId)) r.bans = [...r.bans, target.clientId].slice(-500);
    r.banNames = { ...r.banNames, [publicId(target.clientId)]: target.name };
    delete r.stats.who[target.pid];
    net.io.to(target.id).emit('room:kicked', { by: user.name });
    net.io.in(target.id).socketsLeave(r.code);
    const at = moment(r);
    r.users.delete(target.id);
    await store.removePresence(r.code, target.id).catch(() => {});
    saving.left(r, target, at);
    takeScreenAlong(r, target.clientId);
    systemMsg(r, `${user.name} removed ${target.name}`);
    touch(r); loud(r); broadcast(r, 'users', 'people', 'meta'); // loud: the copy that person is connected to must know at once
    reply({ ok: true });
  }, { control: true });

  // Banned people, for the host's settings: public ids only, never private keys.
  on('room:moderation', async (r, p, reply) => {
    reply({ ok: true, banned: r.bans.map(k => ({ pid: publicId(k), name: r.banNames[publicId(k)] || 'Someone' })) });
  }, { control: true });
  on('user:unban', async (r, p, reply) => {
    const key = r.bans.find(k => publicId(k) === p.pid);
    if (!key) return reply({ ok: false, error: 'That person isn’t banned.' });
    r.bans = r.bans.filter(k => k !== key);
    systemMsg(r, `${r.banNames[p.pid] || 'Someone'} can join again`);
    delete r.banNames[p.pid];
    touch(r); reply({ ok: true });
  }, { control: true });

  socket.on('presence:status', async p => {
    const r = room(), user = me(), { status } = p;
    const stopped = status === 'stopped' && p.position !== undefined && p.position !== null ? Math.max(0, p.position) : null;
    if (!r || !user || (user.status === status && user.stopped === stopped)) return;
    user.status = status;
    user.stopped = stopped;
    await store.setPresence(r.code, user).catch(() => {});
    await refresh(r); // so this news isn't older than what people already have
    broadcast(r, 'presence', 'people');
  });
}

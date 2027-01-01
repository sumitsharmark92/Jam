// What the live server knows about somebody, for them to see, and the way to have it deleted. There are no accounts: a person is
// the random number of their browser, which only that browser has. So nobody can look up anybody else.
import * as store from '../store.js';
import { bucket } from '../limits.js';
import { clean, publicId } from '../text.js';
import { allUsers, exclusive, getRoom, roleOf, touch } from './model.js';
import { removeMessage } from './chat.js';
import { broadcast } from './state.js';
import { endRoom, guestKey } from './lifecycle.js';

const CODE = /^[A-Z0-9]{6}$/;

export function register(on, socket, ctx) {
  const wait = bucket(8, 1 / 8);
  const whoIs = p => (socket.data.account ? `a:${socket.data.account.id}` : ctx.me()?.clientId || guestKey({}, p));
  /** The rooms this browser remembers that still exist and know the person. */
  const roomsOf = async (p, who) => {
    const codes = [...new Set([ctx.room()?.code, ...p.rooms || []].map(c => clean(c, 6).toUpperCase()).filter(c => CODE.test(c)))].slice(0, 12), pid = publicId(who);
    const found = await Promise.all(codes.map(c => getRoom(c).catch(() => null)));
    return found.filter(r => r && (r.members.includes(who) || r.ownerClientId === who || r.messages.some(m => m.pid === pid) || r.plan?.coming[pid]));
  };

  socket.on('me:data', async (p, cb) => {
    const reply = ctx.ack(cb), who = whoIs(p), pid = who && publicId(who);
    if (!who || wait()) return reply({ ok: false, error: 'Wait a moment, then try again.' });
    try {
      const [push, met, list] = await Promise.all([store.getPush(who), store.getMet(who), roomsOf(p, who)]);
      const rooms = await Promise.all(list.map(async r => ({
        code: r.code, name: r.name, role: roleOf(r, who), last: r.lastActive,
        messages: r.messages.filter(m => m.pid === pid && !m.system).map(m => ({ text: m.text, at: m.ts })),
        songs: [r.media, ...r.queue, ...r.pending].filter(t => t?.byPid === pid).map(t => t.title), pictured: Object.hasOwn(r.stats.who, pid),
        likes: ((await store.tastes(r.code).catch(() => null))?.[pid] || []).length, coming: !!r.plan?.coming[pid],
      })));
      reply({ ok: true, rooms, met: Object.values(met).map(x => ({ name: x.name, at: x.at })), push: (push?.subs || []).map(s => { try { return new URL(s.endpoint).hostname; } catch { return '?'; } }) });
    } catch { reply({ ok: false, error: 'The live server can’t reach its storage right now.' }); }
  });

  /** Everything of theirs: messages, their yes to parties, likes, notification addresses, and their name in the lists of hosts. */
  socket.on('me:forget', async (p, cb) => {
    const reply = ctx.ack(cb), who = whoIs(p), pid = who && publicId(who);
    if (!who || wait()) return reply({ ok: false, error: 'Wait a moment, then try again.' });
    try {
      await Promise.all([store.setPush(who, null), store.dropMet(who)]);
      for (const r of await roomsOf(p, who)) {
        if (r.ownerClientId && r.ownerClientId !== who) await store.unmeet(r.ownerClientId, who);
        const others = (await allUsers(r)).some(u => u.clientId !== who);
        await exclusive(r, async () => {
          if (r.ownerClientId === who && !others) return endRoom(r, 'Its host');
          for (const m of r.messages.filter(x => x.pid === pid)) removeMessage(r, m);
          if (r.plan) delete r.plan.coming[pid];
          delete r.stats.who[pid];
          await store.setTaste(r.code, pid, []).catch(() => {});
          r.members = r.members.filter(c => c !== who || [r.ownerClientId, r.hostClientId].includes(who));
          touch(r);
          broadcast(r, 'forget', 'meta');
        });
      }
      reply({ ok: true });
    } catch { reply({ ok: false, error: 'The live server can’t reach its storage right now.' }); }
  });
}

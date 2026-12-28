// Chat: messages, replies, reactions to messages, typing, and reactions to the song.
import { clean, cleanLines, cut } from '../text.js';
import { mask } from '../../shared/words.js';
import { bucket } from '../limits.js';
import { count } from '../log.js';
import * as store from '../store.js';
import { net, can, canControl, exclusive, moment, touch, MESSAGES, PERM_ERRORS } from './model.js';
import { pushMessage } from './state.js';
import { handleGuess } from './game.js';
import { momentIn, pinReaction, pinRemark, remarkAt, unpin } from './pins.js';
import * as saving from '../saving.js';

export const REACTIONS = ['❤️', '🔥', '🎉', '🔦', '😂', '😮', '😢', '💃'];
export const CHAT_REACTIONS = ['❤️', '😂', '🔥', '👍', '😮', '😢'];

/** Takes a message out of the room for everyone. */
export function removeMessage(r, msg) {
  r.messages = r.messages.filter(m => m !== msg);
  r.unsaid = [...r.unsaid.filter(id => id !== msg.id), msg.id].slice(-2 * MESSAGES); // for copies that can't hear about it now (see talk in model.js)
  if (msg.pin) unpin(r, msg.id);
  net.io.to(r.code).emit('chat:removed', { id: msg.id });
  touch(r);
}

export function register(on, socket, { room, me }) {
  const chatWait = bucket(10, 2);   // bursts of 10, then 2 a second
  const reactWait = bucket(14, 5);
  const typingWait = bucket(4, 1);

  on('chat:send', async (r, p, reply, user) => {
    const text = cleanLines(p.text, 500);
    if (!text) return reply({ ok: false });
    if (r.muted.includes(user.clientId)) return reply({ ok: false, error: 'The host muted you in this room.', final: true });
    const guessing = r.game?.status === 'round' && r.game.mode === 'type';
    const mayChat = can(r, user.clientId, 'chat');
    if (!guessing && !mayChat) return reply({ ok: false, error: PERM_ERRORS.chat, final: true });
    // Sent again because the answer got lost on its way: it's here already.
    const cid = clean(p.cid, 40), twin = cid && r.messages.find(m => m.cid === cid && m.pid === user.pid);
    if (twin) return reply({ ok: true, id: twin.id });
    const wait = chatWait();
    if (wait) return reply({ ok: false, retryAfter: wait });
    if (guessing && await handleGuess(r, user, text)) return reply({ ok: true, guessed: true, cid: p.cid });
    if (!mayChat) return reply({ ok: true, wrong: true }); // a wrong guess, not a chat message
    const orig = p.replyTo ? r.messages.find(m => m.id === p.replyTo && !m.system) : null;
    const now = moment(r), pin = remarkAt(r, p.pin);
    const msg = {
      id: `m${now}${Math.random().toString(36).slice(2, 7)}`, cid, pid: user.pid, name: user.name, ...(user.user ? { user: user.user } : {}), photo: user.photo || '', face: user.face || '',
      text: mask(text), ts: now, replyTo: orig ? { id: orig.id, name: orig.name, text: cut(orig.text, 80) } : null, reactions: {}, ...(pin ? { pin } : {}),
    };
    if (pin) pinRemark(r, pin, msg);
    r.stats.messages++;
    count('messages');
    pushMessage(r, msg);
    saving.said(r, msg, user);
    touch(r);
    reply({ ok: true, id: msg.id });
  });

  on('chat:react', async (r, p, reply, user) => {
    if (reactWait()) return reply({ ok: false });
    const msg = r.messages.find(m => m.id === p.id && !m.system);
    if (!msg) return reply({ ok: false, error: 'That message is gone.' });
    const list = msg.reactions[p.emoji] || [];
    msg.reactions[p.emoji] = list.includes(user.pid) ? list.filter(x => x !== user.pid) : [...list, user.pid].slice(-200);
    if (!msg.reactions[p.emoji].length) delete msg.reactions[p.emoji];
    net.io.to(r.code).emit('chat:update', { id: msg.id, reactions: msg.reactions });
    saving.reacted(r, msg);
    touch(r); reply({ ok: true });
  });

  on('chat:delete', async (r, p, reply, user) => {
    const msg = r.messages.find(m => m.id === p.id && !m.system);
    if (!msg) return reply({ ok: false, error: 'That message is gone.' });
    if (msg.pid !== user.pid && !canControl(r, user.clientId)) return reply({ ok: false, error: 'You can delete only your own messages.' });
    removeMessage(r, msg);
    saving.unsaid(r, msg.id);
    reply({ ok: true });
  });

  socket.on('chat:typing', () => {
    const r = room(), user = me();
    if (!r || !user || r.muted.includes(user.clientId) || !can(r, user.clientId, 'chat') || typingWait()) return;
    socket.volatile.to(r.code).emit('chat:typing', { pid: user.pid, name: user.name });
  });

  // Reactions come in floods, so they're counted on their own and added to the room's totals every few seconds.
  socket.on('react', async p => {
    const r = room(), user = me(), { emoji } = p;
    if (!r || !user || r.muted.includes(user.clientId) || reactWait()) return;
    const id = r.media?.id ?? null, at = momentIn(r, p.at);
    r.reacted[emoji] = (r.reacted[emoji] || 0) + 1;
    if (at !== null) r.pinning.push({ key: r.media.key, t: at, emoji, by: user.name });
    r.timers.reacted ||= setTimeout(() => {
      delete r.timers.reacted;
      const all = Object.entries(r.reacted), pins = r.pinning;
      r.reacted = {}; r.pinning = [];
      exclusive(r, () => { for (const [e, n] of all) r.stats.reactions[e] = (r.stats.reactions[e] || 0) + n; for (const x of pins) pinReaction(r, x); touch(r); }).catch(() => {});
    }, 3000);
    const n = (await store.addReaction(r.code, id, emoji).catch(() => null)) ?? (r.songReactions[emoji] || 0) + 1;
    if (r.media?.id === id) r.songReactions[emoji] = Math.max(n, r.songReactions[emoji] || 0);
    net.io.to(r.code).emit('react', { emoji, name: user.name, pid: user.pid, count: n, id, at });
  });
}

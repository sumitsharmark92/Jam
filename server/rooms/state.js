// What browsers see. The room is sent in slices, so a vote sends the queue and nothing else.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { scramble } from '../text.js';
import { positionAt } from '../../shared/timeline.js';
import { pack } from '../../shared/parcel.js';
import { net, allUsers, gameOn, loud, peopleIn, roleOf, canControl, MESSAGES } from './model.js';
import { pinsNow } from './pins.js';
import { linkOf, publicPlan } from './plan.js';
import { publicLoud } from './loud.js';
import { publicShow } from './show.js';
import { publicReels } from './reels.js';
import { openly } from './covers.js';

export const HOST_GRACE_MS = config.hostGraceMs;

export function publicItem(item, { full = false } = {}) {
  if (!item) return null;
  const out = {
    id: item.id, src: item.src, ref: item.ref, type: item.type, title: item.title, author: item.author || '', duration: item.duration || 0,
    art: item.art || '', url: item.url, bg: item.bg !== false, by: item.by || '', byPid: item.byPid || '',
    votes: (item.votes || []).length, voters: item.votes || [],
  };
  if (item.live) out.live = true;
  if (item.pinned) out.pinned = true;
  if (item.auto) out.auto = true;
  if (item.group) out.group = true;
  if (item.want) out.want = item.want;
  if (item.videoId) out.videoId = item.videoId;
  if (item.alt?.length) out.alt = item.alt;
  if (item.src === 'file') Object.assign(out, { size: item.size, mime: item.mime });
  if (full) Object.assign(out, { artBig: item.artBig || '', page: item.page || '', genre: item.genre || '', ...(item.bpm ? { bpm: item.bpm } : {}) });
  if (item.hidden) {
    // Guess the Song: playable, but not readable at a glance.
    return { id: item.id, type: item.type, hidden: true, bg: true, title: 'Mystery song', author: '', duration: 0, art: '', uk: scramble(item.url), alt: [], by: '', byPid: '', votes: 0, voters: [], src: 'game', fid: item.src === 'file' ? scramble(item.ref) : undefined, mime: item.mime };
  }
  return out;
}

export function publicGame(room) {
  const g = room.game;
  if (!g) return null;
  if (g.status === 'loading') return { status: 'loading' };
  const scores = [...g.scores.values()].sort((a, b) => b.points - a.points)
    .map(s => ({ pid: s.pid, name: s.name, points: s.points, streak: s.streak || 0, best: s.best || 0, fastest: s.fastest ?? null, correct: s.correct || 0 }));
  const live = g.status === 'round';
  return {
    status: g.status, mode: g.mode || 'type', round: g.round, total: g.total, startsAt: g.roundStart || null, endsAt: g.endsAt, label: g.label, scores,
    seconds: (g.roundMs || 20000) / 1000, difficulty: g.difficulty || 'normal',
    answered: (g.answers || []).map(x => x.pid), guessed: g.guessed.map(x => x.pid),
    choices: g.choices || null, correct: live ? null : g.correct ?? null,
    hint: live && g.hintAt && Date.now() >= g.hintAt - 200 ? g.hint : null,
    answer: g.answer && !live ? { title: g.answer.title, author: g.answer.author || '', art: g.answer.artBig || g.answer.art || '', page: g.answer.page || '' } : null,
  };
}

const partyOf = room => { const plan = publicPlan(room); return plan && { ...plan, link: linkOf(room) }; };
export const SLICES = {
  meta(room, users) {
    const host = users.find(u => u.clientId === room.hostClientId);
    const someoneCan = users.some(u => canControl(room, u.clientId));
    const app = room.sharerId && room.screen?.id === room.sharerId ? room.screen : null, sharing = app || users.some(u => u.id === room.sharerId);
    return {
      name: room.name, theme: room.theme, settings: room.settings, hostId: host?.id || null, hostName: room.hostName, hostAway: !host,
      awayUntil: !host && room.hostAwaySince && !someoneCan ? room.hostAwaySince + HOST_GRACE_MS : null,
      sharerId: sharing ? room.sharerId : null, sharer: app && { pid: app.pid, name: app.name }, // sharer: a phone's screen, whose name isn't in the list of people
      voice: room.voice.filter(id => users.some(u => u.id === id)),
      skip: { votes: room.skipVotes.size, needed: Math.max(1, Math.ceil(peopleIn(users) / 2)) }, plan: partyOf(room), show: publicShow(room, users),
    };
  },
  play: room => ({ media: publicItem(room.media, { full: true }), playing: room.playing, position: room.position, at: room.at, songReactions: room.songReactions }),
  queue: room => ({ queue: room.queue.map(q => publicItem(q)), auto: room.auto.map(q => publicItem(q)), pending: room.pending.map(q => publicItem(q)) }),
  people: (room, users) => ({
    users: users.map(u => ({
      id: u.id, pid: u.pid, name: u.name, ...(u.user ? { user: u.user } : {}), photo: u.photo || '', face: u.face || '', verified: !!u.verified, role: roleOf(room, u.clientId),
      muted: room.muted.includes(u.clientId), status: u.dropped ? 'offline' : u.status || 'listening', ...(u.stopped != null ? { stopped: u.stopped } : {}), joined: u.joined || 0,
    })),
  }),
  game: room => ({ game: publicGame(room) }),
  loud: (room, users) => ({ loud: publicLoud(room, users) }),
  pins: room => ({ pins: pinsNow(room) }),
  reels: room => ({ reels: publicReels(room) }),
  history: room => ({ history: room.history.filter(h => h.key !== room.media?.key).slice(0, 12).map(q => publicItem(q)) }),
};
const ALL = Object.keys(SLICES);

/** Names for the things in a room's lists (see shared/parcel.js). Long enough that nobody can give their song the name of another one. */
const nameOf = text => crypto.createHash('sha256').update(text).digest('base64url').slice(0, 11);
const message = (room, reason, slices, users) => ({ code: room.code, rev: room.rev, now: Date.now(), reason, slices: Object.fromEntries(slices.map(k => [k, SLICES[k](room, users)])) });
/** The whole room, for people who come in (or missed something). `known`: names of things they still have from before. */
export async function wholeRoom(room, reason, { users = null, packed = true, known = [] } = {}) {
  const all = message(room, reason, ALL, users || await allUsers(room));
  return packed ? pack(all, nameOf, new Set(known)).message : all;
}
/** Sends the named slices of a room to everyone in it (every slice when none are named). */
export async function broadcast(room, reason, ...slices) {
  if (!slices.length || slices.includes('play') || slices.includes('game')) loud(room);
  if (room.reels && (room.playing || gameOn(room))) { room.reels = null; if (slices.length) slices = [...new Set([...slices, 'reels'])]; } // music or a game has begun
  const users = await allUsers(room);
  let news = message(room, reason, slices.length ? slices : ALL, users);
  if (users.every(u => u.packed)) { // everyone here can unpack: leave out what they were sent last time
    const small = pack(news, nameOf, new Set(Object.values(room.sent).flat()));
    Object.assign(room.sent, small.named);
    news = small.message;
  } else room.sent = {};
  net.io.to(room.code).emit('state', news);
}

/** A room as strangers may see it: invite previews and Live rooms. */
export function outsideView(room, people) {
  const m = room.media && !room.media.hidden ? room.media : null;
  return {
    code: room.code, name: room.name, description: room.settings.description || '', theme: room.theme, people, host: room.hostName,
    now: m ? { title: m.title, author: m.author || '', art: openly(m.art), live: !!m.live, playing: room.playing } : null,
    position: positionAt(room, Date.now()), pocket: room.settings.source === 'audio', plan: publicPlan(room, 12), onAir: !!room.show, play: room.settings.perms.play === 'everyone',
  };
}

// ---------- messages from the room itself ----------
export function pushMessage(room, msg) {
  room.messages.push(msg);
  if (room.messages.length > MESSAGES) room.messages.splice(0, room.messages.length - MESSAGES);
  net.io.to(room.code).emit('chat', msg);
}
export function systemMsg(room, text, kind = '') {
  pushMessage(room, { id: `s${Date.now()}${Math.random().toString(36).slice(2, 6)}`, system: true, kind, text, ts: Date.now() });
}

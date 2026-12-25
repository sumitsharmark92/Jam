// Reels together: one list for the whole room, and one swipe moves everybody. YouTube Shorts by topic follow each other
// endlessly; a reel somebody shares, from Instagram too, comes next. Each one loops by the room's clock (`at`), so everyone
// sees the same moment. The room's music pauses meanwhile and goes on afterwards; starting music ends the reels.
import * as sources from '../sources/index.js';
import { clean } from '../text.js';
import { LEAD_RESUME_MS, positionAt } from '../../shared/timeline.js';
import { PERM_ERRORS, can, canControl, exclusive, gameOn, newItemId, touch } from './model.js';
import { arm, playNext } from './playback.js';
import { broadcast, systemMsg } from './state.js';

const LEAD_MS = 700, KEEP_BACK = 30, MOST = 120;

/** What browsers see: the one that's on, a neighbour on either side, and how many are left. */
export function publicReels(room) {
  const x = room.reels;
  if (!x || room.playing || gameOn(room)) return null;
  const small = r => r && { id: r.id, src: r.src, ref: r.ref, title: r.title, author: r.author, duration: r.duration, ...(r.by ? { by: r.by } : {}) };
  return { topic: x.topic, byPid: x.byPid, at: x.at, now: small(x.list[x.i]), next: small(x.list[x.i + 1]) || null, back: x.i > 0, left: x.list.length - x.i - 1 };
}

const item = (t, by = '') => ({ id: newItemId(), src: t.src, ref: t.ref, title: t.title || '', author: t.author || '', duration: t.duration || 0, by });
const news = r => { touch(r); broadcast(r, 'reels', 'reels'); };
const may = (r, user) => (can(r, user.clientId, 'skip') ? '' : PERM_ERRORS.skip);

function open(r, user, topic, list) {
  const was = r.playing;
  if (r.playing) { r.position = positionAt(r, Date.now()); r.playing = false; r.at = Date.now(); arm(r); }
  if (!r.reels) systemMsg(r, `${user.name} started reels`, 'reels');
  r.reels = { topic, byPid: user.pid, list, i: 0, at: Date.now() + LEAD_MS, was: r.reels ? r.reels.was : was, page: '' };
  touch(r);
  broadcast(r, 'reels', 'play', 'reels');
}
/** Why reels can't start here right now, in words. */
const refuse = (r, user) => may(r, user) || (gameOn(r) ? 'A game is running. End it first.'
  : r.settings.source === 'audio' ? 'This room plays only what works with the phone locked. Reels need the screen on.'
    : !r.reels && r.settings.public && !canControl(r, user.clientId) ? 'Only the host can start reels in an open room.' : '');

export function register(on) {
  // { topic }: a name from the list, or any words.
  on('reels:start', async (r, p, reply, user) => {
    const no = refuse(r, user), topic = clean(p.topic, 40) || 'mix';
    if (no) return reply({ ok: false, error: no });
    if (!sources.reels) return reply({ ok: false, error: 'Reels need the internet.' });
    let got;
    try { got = await sources.reels(topic); } catch (e) { return reply({ ok: false, reason: 'none', error: e.busy || e.status === 403 ? 'No more new reels today. Topics somebody already opened still work, and so do links.' : 'Couldn’t load reels right now. Try again in a minute.' }); }
    if (!got.list.length) return reply({ ok: false, reason: 'none', error: `No reels about “${topic}”. Try other words.` });
    await exclusive(r, () => {
      const late = refuse(r, user);
      if (late) return reply({ ok: false, error: late });
      open(r, user, topic, got.list.map(t => item(t)).sort(() => Math.random() - 0.5));
      r.reels.page = got.more;
      reply({ ok: true });
    });
  }, { own: true });

  // One reel by its link. It comes next, after others that people shared; if nothing is on, it opens the reels.
  on('reels:add', async (r, p, reply, user) => {
    if (!can(r, user.clientId, 'add')) return reply({ ok: false, error: PERM_ERRORS.add });
    const link = sources.readReel ? sources.readReel(p.url) : { error: 'Reels need the internet.' };
    if (link.error) return reply({ ok: false, error: link.error });
    const t = link.src === 'youtube' ? await sources.track('youtube', link.ref).catch(() => null) || link : link;
    await exclusive(r, () => {
      const no = r.reels ? '' : refuse(r, user);
      if (no) return reply({ ok: false, error: no });
      const mine = item(t, user.name);
      if (!r.reels) { open(r, user, '', [mine]); return reply({ ok: true, started: true }); }
      const { list, i } = r.reels;
      if (list.slice(i).some(x => x.src === mine.src && x.ref === mine.ref)) return reply({ ok: true, there: true });
      let to = i + 1;
      while (list[to]?.by) to++;
      if (to - i > 30) return reply({ ok: false, error: 'A lot of shared reels are waiting. Watch some first.' });
      list.splice(to, 0, mine);
      news(r);
      reply({ ok: true, ahead: to - i - 1 });
    });
  }, { own: true });

  // { from, step }: from is the reel this person saw, so two people who swipe at the same moment move one reel, not two.
  on('reels:go', async (r, p, reply, user) => {
    const x = r.reels, no = may(r, user);
    if (!x) return reply({ ok: false });
    if (no) return reply({ ok: false, error: no });
    if (x.list[x.i]?.id !== p.from) return reply({ ok: true });
    const to = x.i + (p.step === -1 ? -1 : 1);
    if (to < 0) return reply({ ok: false });
    if (to >= x.list.length) return reply({ ok: false, reason: 'end', error: x.topic ? 'More are on their way…' : 'That was the last one. Pick a topic, or share another.' });
    x.i = to;
    x.at = Date.now() + LEAD_MS;
    if (x.i > KEEP_BACK) { x.list.splice(0, x.i - KEEP_BACK); x.i = KEEP_BACK; }
    news(r);
    reply({ ok: true });
    if (x.page && x.list.length - x.i < 8) more(r);
  });

  on('reels:end', async (r, p, reply, user) => {
    const no = may(r, user);
    if (no) return reply({ ok: false, error: no });
    if (r.reels) {
      const { was } = r.reels;
      r.reels = null;
      if (!r.media && r.queue.length) { playNext(r); return reply({ ok: true }); } // songs somebody added meanwhile
      if (was && r.media) { r.playing = true; r.at = Date.now() + LEAD_RESUME_MS; }
      touch(r); arm(r);
      broadcast(r, 'reels', 'play', 'reels');
    }
    reply({ ok: true });
  });
}

/** The next page of the same topic, before the list runs out. */
async function more(r) {
  const x = r.reels, { topic, page } = x;
  x.page = '';
  const got = await sources.reels(topic, page).catch(() => null);
  if (!got) return;
  await exclusive(r, () => {
    if (r.reels?.topic !== topic) return;
    const have = new Set(r.reels.list.map(t => t.ref));
    r.reels.list.push(...got.list.filter(t => !have.has(t.ref)).map(t => item(t)));
    r.reels.list.length = Math.min(MOST, r.reels.list.length);
    r.reels.page = got.more;
    news(r);
  }).catch(() => {});
}

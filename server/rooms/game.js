// Guess the Song. Everyone hears the same mystery clip at the same moment.
// tap: pick one of four answers. type: write the song or artist. Faster answers and streaks score more.
// Clips come only from sources that allow hidden playback (never YouTube, whose video must be visible).
import * as sources from '../sources/index.js';
import { clean, decent, shuffle, answerParts, isCorrectGuess, maskTitle } from '../text.js';
import { LEAD_NEW_MS, positionAt } from '../../shared/timeline.js';
import { log, count, safely } from '../log.js';
import { rooms, allUsers, can, exclusive, gameOn, newItemId, touch, PERM_ERRORS } from './model.js';
import { broadcast, systemMsg } from './state.js';
import { arm, makeItem } from './playback.js';

const REVEAL_MS = 6000;

function clipStart(item) {
  const d = item.duration || 0;
  if (!d) return 5;
  const hi = Math.max(0, d - 32), lo = Math.min(20, d / 5);
  return Math.max(0, Math.min(hi, Math.max(lo, d * 0.3 + (Math.random() * 20 - 10))));
}

// Round timers. Every server copy with players runs them; the first to get the room's turn moves the game on.
export function ensureClock(room) {
  const g = room.game;
  if (!g || !['round', 'reveal'].includes(g.status) || !g.endsAt) { stopClock(room); return; }
  const { round, status } = g, key = `${round}:${status}`;
  if (room.timers.game?.key === key) return;
  stopClock(room);
  room.timers.game = { key, handle: setTimeout(() => advance(room, round, status), Math.max(0, g.endsAt - Date.now())) };
  if (status === 'round' && g.hintAt > Date.now()) room.timers.hint = setTimeout(safely('hint', () => room.game?.round === round && room.game.status === 'round' && broadcast(room, 'hint', 'game')), g.hintAt - Date.now());
}
function stopClock(room) {
  clearTimeout(room.timers.game?.handle); clearTimeout(room.timers.hint);
  delete room.timers.game; delete room.timers.hint;
}
function advance(room, round, status) {
  if (rooms.get(room.code) !== room) return;
  exclusive(room, () => {
    const g = room.game;
    if (!g || g.round !== round || g.status !== status) return ensureClock(room); // another copy did it already
    if (status === 'round') revealRound(room); else nextRound(room);
  }).catch(e => log.error('game_clock', e));
}

function nextRound(room) {
  const g = room.game;
  if (!g || rooms.get(room.code) !== room) return;
  g.round++;
  if (g.round > g.total) return endGame(room);
  const item = g.items[g.round - 1];
  const now = Date.now();
  g.answer = item;
  g.parts = answerParts(item.title, item.author);
  g.guessed = [];
  g.answers = [];
  g.status = 'round';
  g.roundStart = now + LEAD_NEW_MS;
  g.endsAt = g.roundStart + g.roundMs;
  if (g.mode === 'tap') {
    const others = shuffle(g.pool.filter(t => t.key !== item.key && t.title !== item.title)).slice(0, 3);
    const options = shuffle([item, ...others]);
    g.choices = options.map(t => ({ title: t.title, author: t.author || '' }));
    g.correct = options.indexOf(item);
    g.hintAt = null;
  } else {
    // A clue part-way through: only first letters shown (easy: early, normal: late, hard: none).
    const after = { easy: 0.4, normal: 0.65 }[g.difficulty];
    g.hint = maskTitle(item.title);
    g.hintAt = after ? g.roundStart + g.roundMs * after : null;
  }
  Object.assign(room, { media: { ...item, id: newItemId(), by: '', hidden: true }, position: clipStart(item), at: g.roundStart, playing: true });
  arm(room);
  ensureClock(room);
  touch(room);
  broadcast(room, 'game', 'game', 'play');
}

function revealRound(room) {
  const g = room.game;
  if (!g || g.status !== 'round') return;
  g.status = 'reveal';
  for (const [cid, sc] of g.scores) if (!g.guessed.some(x => x.clientId === cid)) sc.streak = 0;
  g.endsAt = Date.now() + REVEAL_MS;
  // The clip keeps playing through the reveal, now with its name shown.
  room.media = { ...room.media, hidden: false };
  const who = g.guessed.length ? `Got it: ${g.guessed.map(x => x.name).join(', ')}` : 'Nobody got it';
  systemMsg(room, `Round ${g.round}: “${g.answer.title}”${g.answer.author ? ` by ${g.answer.author}` : ''}. ${who}.`, 'game');
  ensureClock(room);
  touch(room);
  broadcast(room, 'game', 'game', 'play');
}

export function endGame(room, silent = false) {
  const g = room.game;
  if (!g) return;
  stopClock(room);
  g.status = 'over';
  g.endsAt = null;
  // Back to what was on before, from the same spot.
  const prev = g.prev || {};
  Object.assign(room, { media: prev.media || null, position: prev.position || 0, playing: !!(prev.media && prev.playing), at: Date.now() + LEAD_NEW_MS });
  const top = [...(g.scores?.values() || [])].sort((a, b) => b.points - a.points)[0];
  if (top?.points > 0) room.stats.winners[top.name] = (room.stats.winners[top.name] || 0) + 1;
  if (!silent) systemMsg(room, top?.points > 0 ? `Game over. ${top.name} wins with ${top.points} points!` : 'Game over.', 'win');
  arm(room);
  touch(room);
  broadcast(room, 'game', 'game', 'play', 'history', 'queue');
}

function score(room, user, { hintUsed = false } = {}) {
  const g = room.game;
  const elapsed = Math.max(0, (Date.now() - g.roundStart) / 1000);
  const first = g.guessed.length === 0;
  const s = g.scores.get(user.clientId) || { pid: user.pid, name: user.name, points: 0 };
  s.pid = user.pid;
  s.name = user.name;
  s.streak = (s.streak || 0) + 1;
  s.best = Math.max(s.best || 0, s.streak);
  s.correct = (s.correct || 0) + 1;
  s.fastest = Math.round(Math.min(s.fastest ?? Infinity, elapsed) * 10) / 10;
  const base = Math.max(2, Math.ceil(10 * (1 - elapsed / (g.roundMs / 1000))));
  const points = Math.max(1, base - (hintUsed ? 2 : 0)) + (first ? 2 : 0) + Math.min(s.streak - 1, 3);
  s.points += points;
  g.guessed.push({ clientId: user.clientId, pid: user.pid, name: user.name });
  g.scores.set(user.clientId, s);
  return { points, first, streak: s.streak };
}
async function revealWhenAllDone(room, done) {
  const g = room.game;
  const { round } = g;
  const players = new Set((await allUsers(room)).filter(u => u.status !== 'away' && !u.dropped).map(u => u.clientId));
  if (room.game !== g || g.round !== round || g.status !== 'round') return;
  if ([...players].every(c => done.has(c))) revealRound(room); else broadcast(room, 'game', 'game');
}

/** A chat message during a typed round. True when it was a correct answer (so it isn't shown). */
export async function handleGuess(room, user, text) {
  const g = room.game;
  if (!g || g.status !== 'round' || g.mode !== 'type' || !isCorrectGuess(text, g.parts)) return false;
  if (g.guessed.some(x => x.clientId === user.clientId)) return true;
  const r = score(room, user, { hintUsed: g.hintAt && Date.now() >= g.hintAt });
  touch(room);
  const extras = [r.first ? 'first!' : '', r.streak >= 2 ? `${r.streak} in a row` : ''].filter(Boolean).join(', ');
  systemMsg(room, `${user.name} guessed it! +${r.points}${extras ? ` (${extras})` : ''}`, 'win');
  await revealWhenAllDone(room, new Set(g.guessed.map(x => x.clientId)));
  return true;
}

export function register(on) {
  on('game:start', async (r, p, reply, user) => {
    if (!can(r, user.clientId, 'games')) return reply({ ok: false, error: PERM_ERRORS.games });
    const mode = p.mode === 'type' ? 'type' : 'tap';
    const need = mode === 'tap' ? 4 : 3;
    const rounds = Math.max(3, Math.min(12, Number(p.rounds) || 5));
    const since = Date.now(), loading = () => r.game?.status === 'loading' && r.game.since === since;
    const mine = await exclusive(r, () => {
      const stuck = r.game?.status === 'loading' && since - (r.game.since || 0) > 30000;
      if (gameOn(r) && !stuck) return false;
      r.game = { status: 'loading', since };
      touch(r);
      broadcast(r, 'game', 'game');
      return true;
    });
    if (!mine) return reply({ ok: false, error: 'A game is already running.' });
    let pool = [], label;
    const fail = error => exclusive(r, () => { if (loading()) { r.game = null; touch(r); broadcast(r, 'game', 'game'); } reply({ ok: false, error }); });
    try {
      if (p.source === 'room') {
        label = 'Songs from this room';
        const seen = new Set();
        const usable = list => list.filter(i => i.bg && !i.live && !i.hidden && i.type === 'audio' && !seen.has(i.key) && seen.add(i.key)).map(i => ({ ...i }));
        pool = usable([...r.history, ...r.queue]);
        if (pool.length < need) pool.push(...usable(r.auto)); // autoplay picks fill up a short list
        if (pool.length < need) return fail(`Play or queue at least ${need} songs first. YouTube videos and radio can’t be used here.`);
      } else {
        const category = clean(p.query, 60);
        if (!category) return fail('Pick a category or type an artist.');
        label = decent(category, 60);
        pool = (await sources.gamePool(category)).map(t => makeItem(t));
        if (pool.length < need) return fail('Couldn’t find enough songs. Try another category.');
      }
    } catch { return fail('Couldn’t load songs. Try again.'); }
    const items = shuffle([...pool]).slice(0, rounds);
    const seconds = [10, 15, 20, 30].includes(Number(p.seconds)) ? Number(p.seconds) : mode === 'tap' ? 15 : 20;
    await exclusive(r, async () => {
      if (rooms.get(r.code) !== r || !loading()) return reply({ ok: false });
      const players = await allUsers(r);
      r.game = {
        status: 'round', mode, round: 0, total: items.length, items, pool: pool.slice(0, 60).map(({ key, title, author }) => ({ key, title, author })),
        scores: new Map(players.map(u => [u.clientId, { pid: u.pid, name: u.name, points: 0, streak: 0, best: 0, correct: 0 }])), guessed: [], answers: [],
        prev: { media: r.media, playing: r.playing, position: positionAt(r, Date.now()) }, // what to go back to afterwards
        label, roundMs: seconds * 1000, difficulty: ['easy', 'normal', 'hard'].includes(p.difficulty) ? p.difficulty : 'normal',
      };
      count('games_started');
      systemMsg(r, `Guess the Song: ${items.length} rounds of “${label}”. ${mode === 'tap' ? 'Tap the right answer.' : 'Type your guesses.'}`, 'game');
      nextRound(r);
      reply({ ok: true });
    });
  }, { own: true });

  // Tap mode: one answer each round.
  on('game:answer', async (r, p, reply, user) => {
    const g = r.game;
    if (g?.status !== 'round' || g.mode !== 'tap' || p.round !== g.round) return reply({ ok: false, error: 'That round has ended.' });
    if (g.answers.some(a => a.clientId === user.clientId)) return reply({ ok: false, error: 'You’ve already answered.' });
    const choice = Number(p.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice >= g.choices.length) return reply({ ok: false });
    g.answers.push({ clientId: user.clientId, pid: user.pid, choice });
    const right = choice === g.correct;
    const res = right ? score(r, user) : null;
    touch(r);
    reply({ ok: true, correct: right, points: res?.points || 0, streak: res?.streak || 0, first: !!res?.first });
    await revealWhenAllDone(r, new Set(g.answers.map(a => a.clientId)));
  });

  on('game:stop', async (r, p, reply, user) => {
    if (!can(r, user.clientId, 'games')) return reply({ ok: false, error: PERM_ERRORS.games });
    if (!gameOn(r)) return reply({ ok: false });
    endGame(r);
    reply({ ok: true });
  });

  on('game:close', async (r, p, reply, user) => {
    if (!can(r, user.clientId, 'games')) return reply({ ok: false, error: PERM_ERRORS.games });
    if (gameOn(r)) return reply({ ok: false });
    r.game = null;
    touch(r); broadcast(r, 'game', 'game');
    reply({ ok: true });
  });
}

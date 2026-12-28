// Small text helpers shared by the server's features.
import crypto from 'node:crypto';
import { mask } from '../shared/words.js';

/** Cut to a length, but never through the middle of an emoji: nothing can show half of one, and Postgres can't keep it. */
export const cut = (s, max) => s.trimStart().slice(0, max).replace(/\p{Surrogate}/gu, '').trimEnd().replace(/(?<!\p{M})[\u200c\u200d]+$/u, '');
/** Characters nobody can see are only good for tricks: a name that looks empty, or like someone else's. */
const UNSEEN = /[\u0000-\u001f\u007f\u00ad\u115f\u1160\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\uffa0]+/g;
/** Except a joiner that belongs to an emoji (❤️‍🔥) or to the spelling of a word (दर्‍या): between two such characters, or after a
 *  sign on a letter. Those scripts start with Arabic; before it come Latin, Greek and Cyrillic, which have no use for joiners. */
const unseen = (c, at, all) => (/^[\u200c\u200d]$/.test(c) && all[at - 1] >= '\u0600' && (all[at + 1] >= '\u0600' || /\p{M}/u.test(all[at - 1])) ? c : ' ');
/** Nobody needs more than this to fill `max` characters, so what's beyond isn't even looked at: a huge text costs no more than a long one. */
const near = (s, max) => String(s ?? '').slice(0, max * 4 + 200);
/** One line of clean text, cut to a length. */
export const clean = (s, max) => cut(near(s, max).replace(/\s+/g, ' ').replace(UNSEEN, unseen).replace(/ {2,}/g, ' '), max);
/** The same for what people write to each other: line breaks stay, but no more than one empty line in a row.
 *  Every run of blanks becomes one space first. (Looking for "spaces, then a line break" among thousands of spaces takes a time that
 *  grows with the square of their number: one long message could keep the server busy for minutes.) */
export const cleanLines = (s, max) => cut(near(s, max).replace(/\r/g, '').replace(/(?:[^\S\n]|[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e])+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n'), max);
/** The same, for names and titles that people type and others see: abusive words are dotted out. */
export const decent = (s, max) => mask(clean(s, max));
/** A public id that can't be turned back into the private one. */
export const publicId = clientId => crypto.createHash('sha256').update(`jam:${clientId}`).digest('base64url').slice(0, 12);
/** Keeps a mystery song's link from being readable at a glance. */
export const scramble = s => Buffer.from(String(s)).toString('base64').split('').reverse().join('');
export const httpsUrl = (u, max = 600) => {
  try { const x = new URL(String(u)); return x.protocol === 'https:' && x.href.length <= max ? x.href : ''; } catch { return ''; }
};
export const shuffle = a => {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

// ---------- matching typed guesses ----------
export const normalize = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

/** The things a correct guess may say: the title, the film, the artist. */
export function answerParts(title, artist = '') {
  let t = String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  t = t.replace(/\(.*?\)|\[.*?\]|\{.*?\}/g, ' ');
  t = t.replace(/\b(official|music|video|lyrics?|lyrical|audio|full song|full video|song|hd|4k|8k|remastered|remaster|visualizer|mv|feat|ft)\b\.?/g, ' ');
  const parts = t.split(/\s[-–—|:]\s|\||\/|,|\bx\b|&|\bfeat\b|\bft\b/).map(normalize).filter(p => p.length >= 3);
  return [...new Set([normalize(t), ...parts, normalize(artist)].filter(p => p.length >= 3))];
}
function similarity(a, b) {
  if (a === b) return 1;
  const m = a.length, n = b.length;
  if (!m || !n || Math.abs(m - n) > 0.2 * Math.max(m, n)) return 0; // so different in length that it can't be 80% the same: not worth comparing letter by letter
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}
export function isCorrectGuess(guess, parts) {
  const g = normalize(guess);
  if (g.length < 3) return false;
  return parts.some(p => g === p || similarity(g, p) >= 0.8 || (p.includes(g) && g.length >= Math.max(4, p.length * 0.6)) || (g.includes(p) && p.length >= 4));
}
/** "Tum Hi Ho (Official Video)" becomes "T__  H_  H_". */
export function maskTitle(title) {
  const t = String(title || '').replace(/\(.*?\)|\[.*?\]/g, ' ').split(/\s[-–—|:]\s|\|/)[0].replace(/\s+/g, ' ').trim();
  return t.split(' ').map(w => [...w].map((c, i) => (i === 0 || !/[\p{L}\p{N}]/u.test(c) ? c : '_')).join('')).join('  ');
}

// Swap: the way out of a wrong match. A song on somebody's list was found as something else, or not at all: here's what it could be
// instead, the likeliest first. One tap takes it. In a room it takes the wrong one's place for everybody, also while that plays;
// in the library it stays with the list for good.
// Listens: swap:open ({ song: one from a list, or from the room's queue; then: what to do with the one that's chosen })
import './swap.css';
import { $, $$, btn, dialogSetup, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { ask, reply } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { keyOf, listed, unknown } from '../../utils/media.js';
import { songInSpotify } from '../../utils/spotify.js';
import { toFind } from '../bring/read.js';
import { asListed, foundSong } from '../library/store.js';
import { skeletonRows, songFace } from '../songs/index.js';
import { others } from '../songs/lookup.js';
import { inSpotify } from '../songs/spotify.js';

const dialog = dialogSetup($('#swapDialog')), list = $('#swapList'), tube = $('#swapTube');
let song = null, then = null, turn = 0;
const inQueue = () => !!song.want && !!song.id;
/** What the list called it. (Where a list didn't say who it's by, what was found said it, and that may be the mistake.) */
const named = () => song.want || { title: song.title, author: listed(song).endsWith('~') ? '' : song.author || '' };
const quoted = (title, author) => `“${title}”${author ? ` by ${author}` : ''}`;
/** What plays for it today, or '' when nothing does. */
const today = () => (unknown(song) ? '' : inQueue() ? quoted(song.title, song.author) : song.plays ? quoted(...song.plays) : quoted(song.title, song.author));

on('swap:open', o => {
  ({ song, then = null } = o);
  const { title, author } = named();
  setText($('#swapTitle'), unknown(song) ? `Choose a song for “${title}”` : `Swap “${title}”`);
  setText($('#swapNote'), unknown(song) ? `These come closest to ${quoted(title, author)} on Audius.` : `Now it plays ${today()}. Tap the right one.`);
  tube.hidden = true; tube.replaceChildren();
  drawElse();
  if (!dialog.open) dialog.showModal();
  look();
});

const row = t => {
  const li = el('li', 'song', ...songFace(t), btn('hit', '', () => take(t, li), { aria: `Use ${t.title}${t.author ? ` by ${t.author}` : ''}` }));
  return li;
};
const again = (text, run) => el('div', 'empty', el('p', null, text), btn('btn small', 'Try again', run));
async function look() {
  const mine = ++turn, { title, author } = named();
  list.replaceChildren(skeletonRows(5));
  const r = S.offline ? { why: 'offline' } : await others({ title, author });
  if (mine !== turn) return;
  const rest = (r.list || []).filter(t => keyOf(t) !== keyOf(song));
  if (r.why) return list.replaceChildren(again(r.why === 'later' ? 'Audius isn’t answering right now.' : 'There’s no internet connection.', look));
  list.replaceChildren(rest.length ? el('ul', 'songs', ...rest.map(row)) : el('p', 'muted', `Audius has nothing else that comes close to “${title}”.`));
}
/** YouTube comes last, and only when somebody asks for it: its songs need every phone's screen on. */
async function youtube() {
  const mine = turn, { title, author } = named();
  tube.hidden = false;
  tube.replaceChildren(el('h3', null, 'YouTube'), skeletonRows(3));
  drawElse({ tube: false });
  let r = null;
  try { r = await (await fetch(`/api/search?${new URLSearchParams({ kind: 'videos', q: `${title} ${author}`.trim().toLowerCase() })}`)).json(); } catch { /* said below */ }
  if (mine !== turn) return;
  const found = r?.ok ? r.videos.filter(t => keyOf(t) !== keyOf(song)).slice(0, 8) : [];
  tube.replaceChildren(el('h3', null, 'YouTube'), found.length ? el('ul', 'songs', ...found.map(row)) : el('p', 'muted', !r ? 'There’s no internet connection.' : r.down?.length ? 'YouTube’s free searches are used up for today.' : 'YouTube has nothing for it.'));
}
const pocket = () => S.room?.settings.source === 'audio';
function drawElse({ tube: may = true } = {}) {
  const mine = !song.want || song.byPid === S.myPid;
  $('#swapElse').replaceChildren(...[
    may && !S.offline && !pocket() && S.config.sources.youtube && btn('word-key', 'Look on YouTube', youtube),
    !inQueue() && !unknown(song) && btn('word-key', 'None of these', none),
    mine && btn('word-key', 'Open in Spotify', () => inSpotify(songInSpotify({ ...named(), sp: song.sp }))),
  ].filter(Boolean));
}

/** This one it is. */
async function take(t, li) {
  const was = song, after = then, { title, author } = named();
  if (inQueue()) {
    li.setAttribute('aria-busy', 'true');
    const r = await ask('queue:swap', { id: was.id, track: { src: t.src, ref: t.ref } });
    li.removeAttribute('aria-busy');
    if (!r?.ok) return reply(r);
    if (was.byPid === S.myPid) for (const artist of new Set([author, ''])) foundSong(keyOf(toFind({ title, artist })), t, { picked: true }); // my own list plays the right one from now on
    dialog.close();
    return toast(r.started ? `Playing “${r.title}” instead` : `“${r.title}” takes its place`);
  }
  foundSong(listed(was), t, { picked: true });
  dialog.close();
  if (after) after({ ...t, ...asListed(was, t) }); else toast(`“${title}” now plays ${quoted(t.title, t.author)}`);
}
/** What's found for it is wrong, and so is everything else: better nothing than that. */
function none() {
  const was = song, { title } = named();
  foundSong(listed(was), null, { picked: true });
  dialog.close();
  toast(`“${title}” has no match now, so it’s left out`, { action: { label: 'Undo', run: () => foundSong(listed(was), { ...was, title: was.plays?.[0] || was.title, author: was.plays?.[1] ?? was.author }, { picked: true }) } });
}
on('room:left', () => { if (dialog.open && inQueue()) dialog.close(); });
dialog.addEventListener('close', () => {
  turn++;
  // A dialog gives the keyboard back to the key that opened it. That row has been drawn anew, so to the same key there.
  if (document.activeElement === document.body && !inQueue()) $$('.song.brought').find(li => li.dataset.listed === listed(song))?.querySelector('.keys button')?.focus({ preventScroll: true });
});

// Group picks: songs that fit the people in the room, with the reason. Nobody's likes are used until they add them.
// Listens: room:entered, room:rejoined, room:left, render, engine:change, tab:change, library:change
import './picks.css';
import { $, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, alone, can, people } from '../../core/state.js';
import { ask, reply, socket } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { changed } from '../../utils/changed.js';
import { store } from '../../utils/storage.js';
import { keyOf } from '../../utils/media.js';
import { nowPlaying } from '../../engine/index.js';
import { library } from '../library/store.js';
import { panelVisible } from '../shell/index.js';
import { addSongs, songRow } from '../songs/index.js';

const KEY = 'jam:taste';
const wants = () => store.get(KEY) === '1';
let shared = [], picks = [], asked = 0, timer = null, songId = null;

/** What I'd bring along: liked songs first, then what I've played lately. Never my own files or links. */
function mine() {
  const { liked, history } = library(), have = new Set(liked.map(keyOf));
  return [...liked.slice(0, 40), ...history.filter(t => !have.has(keyOf(t))).slice(0, 20)]
    .filter(t => ['audius', 'jamendo', 'youtube'].includes(t.src)).map(({ src, ref, title, author }) => ({ src, ref, title, author }));
}
async function share({ quiet = false } = {}) {
  const songs = mine();
  if (!songs.length) return quiet ? undefined : toast('Like a few songs first: tap the heart while one plays.');
  const r = await ask('taste:add', { songs });
  if (!r?.ok) return quiet ? undefined : reply(r);
  store.set(KEY, '1');
  if (!quiet) toast('Your likes are in the mix');
}
/** Turns it on or off for every room, from Settings. */
export async function setTaste(yes) {
  store.set(KEY, yes ? '1' : '0');
  if (S.roomCode) await (yes ? share() : ask('taste:remove').then(reply));
}
export const tasteOn = wants;

// ---------- asking for picks: only while someone looks at them ----------
function look() {
  if (!S.roomCode || alone() || !panelVisible('queue')) return;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    asked = Date.now();
    const r = await ask('taste:picks', { for: shared.join() });
    if (!r?.ok || !S.room) return;
    ({ shared, picks } = r);
    draw();
  }, Date.now() - asked > 4000 ? 60 : 1500);
}
const names = list => (list.length > 2 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} more` : list.join(' and '));
const mineFirst = list => { const me = S.room.users.find(u => u.pid === S.myPid)?.name; return list.includes(me) ? ['you', ...list.filter(n => n !== me)] : list; };
function why({ fans, near }) {
  const a = mineFirst(fans), b = mineFirst(near);
  if (a.length > 1) return `Liked by ${names(a)}`;
  if (b.length) return `Liked by ${a[0]}, and ${names(b)} ${b.length > 1 || b[0] === 'you' ? 'like' : 'likes'} the artist`;
  return `Liked by ${a[0]}`;
}
function draw() {
  if (!S.room) return;
  const box = $('#picksBox'), inIt = shared.includes(S.myPid), some = shared.length > 0;
  box.hidden = alone();
  if (box.hidden || !changed('picks', [picks.map(p => [keyOf(p), p.fans, p.near]), shared, inIt, can('add'), S.room.queue.map(q => q.id)])) return;
  const who = people().filter(u => shared.includes(u.pid) && u.pid !== S.myPid).map(u => u.name);
  setText($('#picksText'), !some ? 'Add your likes and Humtaal finds songs that fit everyone here.'
    : inIt ? (who.length ? `From your likes and ${names(who)}’s.` : 'From your likes so far. Your friends can add theirs.') : `${names(who)} added ${who.length > 1 ? 'their' : 'some'} likes. Add yours too.`);
  $('#picksJoin').hidden = inIt;
  $('#picksNote').hidden = inIt;
  $('#picksMix').hidden = !some || !picks.length || !can('add');
  const queued = new Set(S.room.queue.map(keyOf));
  $('#picksList').replaceChildren(...picks.filter(p => !queued.has(keyOf(p))).slice(0, 6).map(p => songRow(p, { add: can('add'), note: why(p) })));
}
$('#picksJoin').onclick = () => share();
$('#picksMix').onclick = async () => {
  const b = $('#picksMix');
  b.disabled = true;
  const r = await ask('taste:picks', { mix: true, for: shared.join() });
  b.disabled = false;
  if (!r?.ok || !r.picks.length) return toast('No songs to mix right now.');
  addSongs(r.picks.slice(0, 10));
};

socket.on('taste', ({ shared: s }) => { shared = s; draw(); look(); });
const enter = () => { shared = []; picks = []; if (wants()) share({ quiet: true }); look(); };
on('room:entered', enter);
on('room:rejoined', () => { if (wants()) share({ quiet: true }); });
on('room:left', () => { shared = []; picks = []; clearTimeout(timer); });
on('tab:change', look);
on('render', draw);
on('engine:change', () => { const id = nowPlaying()?.id; if (id !== songId) { songId = id; look(); } });
let later;
on('library:change', () => { clearTimeout(later); later = setTimeout(() => { if (S.roomCode && wants() && shared.includes(S.myPid)) share({ quiet: true }); }, 4000); });

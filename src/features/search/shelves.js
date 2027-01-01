// Shelves of songs, for whoever doesn't know yet what to look for: their own first, then what's played a lot, and stations.
// Each loads when somebody comes close to it.
import { el, setText } from '../../ui/dom.js';
import { pageOf } from '../../core/views.js';
import { changed } from '../../utils/changed.js';
import { store } from '../../utils/storage.js';
import { library } from '../library/store.js';
import { skeletonCards, songCard } from '../songs/index.js';

const hour = new Date().getHours();
const mood = hour < 11 ? ['mood:chill', 'An easy start'] : hour < 17 ? ['mood:focus', 'In the background while you work'] : hour < 22 ? ['mood:party', 'Turn it up'] : ['mood:romance', 'Late and slow'];
const SHELVES = [
  ['trending', 'Trending this week'],
  ['radio:bollywood', 'Bollywood, live on the radio', 'stations'],
  ['desi', 'Desi beats, covers and mashups'],
  mood,
  ['radio:punjabi', 'Punjabi radio', 'stations'],
  ['genre:lofi', 'Lo-fi'],
  ['radio:tamil', 'Tamil radio', 'stations'],
  ['genre:electronic', 'Electronic'],
  ['radio:india', 'More stations from India', 'stations'],
  ['genre:hiphop', 'Hip-hop'],
];
const KEPT = 'jam:shelves'; // what the first ones held last time, in case they don't load
const ask = async shelf => {
  try { const r = await (await fetch(`/api/browse?shelf=${encodeURIComponent(shelf)}`)).json(); return r.ok ? r.items : null; } catch { return null; }
};
/** A shelf's songs. If they don't come, once more a moment later, and then what was there last time. */
async function load(shelf) {
  const items = await ask(shelf) || (await new Promise(done => setTimeout(done, 1200)), await ask(shelf)), first = SHELVES.slice(0, 3).some(s => s[0] === shelf);
  if (!items) return store.json(KEPT, {})[shelf] || null;
  if (first && items.length) store.set(KEPT, JSON.stringify({ ...store.json(KEPT, {}), [shelf]: items.slice(0, 12) }));
  return items;
}
function shelf([id, title, cls = '']) {
  const strip = el('ul', `strip ${cls}`.trim(), ...skeletonCards()), note = el('p', 'muted'), box = el('section', 'shelf', el('h2', null, title), strip, note);
  note.setAttribute('role', 'status');
  const near = new IntersectionObserver(([e]) => { if (e.isIntersecting) { near.disconnect(); fill(); } }, { root: pageOf('search'), rootMargin: '400px' });
  async function fill() {
    setText(note, '');
    strip.classList.add('arriving');
    let items = await load(id);
    if (!items && box === first && (items = await load('radio:bollywood'))?.length) { setText(box.querySelector('h2'), 'Live on the radio'); strip.classList.add('stations'); } // Audius doesn't answer: stations hardly ever fail
    strip.classList.remove('arriving');
    if (items?.length) return strip.replaceChildren(...items.slice(0, 24).map(songCard));
    if (items || box !== first) return drop(box); // nothing there today. Only the first one goes on trying, as long as it's looked at
    setText(note, navigator.onLine === false ? 'You’re offline. Music comes back with your connection.' : 'Music is taking a moment…');
    setTimeout(() => near.observe(box), 15000);
  }
  near.observe(box);
  return box;
}
let first = null, rest = [];
function drop(box) { box.hidden = true; rest = rest.filter(b => b !== box); }
/** All of them, the first apart: it stands higher on the page. */
export function shelves() { if (!first) [first, ...rest] = SHELVES.map(shelf); return { first, rest }; }

let own = null;
/** What somebody has heard or liked, once there's some of it. */
export function mine() {
  const { liked, history } = library(), what = history.length >= 4 ? ['Played lately', history] : liked.length >= 4 ? ['Your liked songs', liked] : null;
  if (!changed('search-mine', what ? [what[0], what[1].slice(0, 20).map(t => t.ref)] : null)) return own;
  own = what && el('section', 'shelf', el('h2', null, what[0]), el('ul', 'strip', ...what[1].slice(0, 20).map(songCard)));
  return own;
}

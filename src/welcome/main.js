// The homepage (sumit-labs.me), for somebody who's new: the first screen and nothing else (src/front). What's done here goes on in
// the app, one page further: the name is kept where the app keeps it, so nobody is asked twice, and it's never put in an address.
import '../ui/ground.css';
import { figure, pills } from '../front/index.js';
import { lookOf } from '../../shared/looks.js';
import { clientId, session, store } from '../utils/storage.js';
import { wear } from './cover.js';

const $ = s => document.querySelector(s), meta = name => $(`meta[name="${name}"]`)?.content || '', LIVE = meta('jam-live-url');

/** The app is fetched while they're still typing. */
const fetchAhead = () => { for (const href of meta('jam-next').split(' ').filter(Boolean)) document.head.append(Object.assign(document.createElement('link'), { rel: 'prefetch', href })); };
// The live server sleeps after a quiet quarter of an hour, and getting up takes it most of a minute. Whoever looks at this page may
// want a room soon, so it's woken now.
if (LIVE) addEventListener('load', () => { fetch(`${LIVE}/healthz`, { mode: 'no-cors' }).catch(() => {}); });

/** On to the app, so that "back" doesn't lead from the room to this page, but to where they came from. */
function leave(to, name) {
  if (name) store.set('jam:name', name);
  location.replace(to);
}
/** `what` is done by the app as soon as it's there (src/features/home/index.js). */
const then = (what, name) => { session.set('jam:go', what); leave('/jam', name); };

const pill = pills({
  live: LIVE, wear, touched: fetchAhead,
  start: name => then('start', name),
  // With a name there's nothing left to ask: straight in. Without one, the invitation asks for it.
  join: (code, name) => { if (name) session.set('jam:in', code); leave(`/?room=${code}`, name); },
});
$('#frontPlan').addEventListener('click', () => then('party', pill.name()));
$('#frontOffline').addEventListener('click', () => then('offline', pill.name()));

figure(lookOf({ face: store.get('jam:face') || '', pid: clientId })); // the same figure they'll have inside
if (!pill.name()) pill.fill({ name: store.get('jam:name') || '' }); // (somebody we know, who came to look at /welcome)

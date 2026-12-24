// Pictures that keep trying. Audius stores each cover on several servers, and now and then one of them is away or very
// slow. The spare servers are named after the # of a cover's address (see server/sources/audius.js), so wherever the
// address goes (the queue, your liked songs, a friend's phone), the others go with it.
const SLOW_MS = 6000, AWAY_MS = 5 * 60000;
const away = new Map(); // server -> when it last let us down
const host = url => url.split('/')[2];
const down = url => Date.now() - (away.get(host(url)) ?? -AWAY_MS) < AWAY_MS;

/** All addresses of a picture, with the servers that let us down a moment ago at the end. */
function addresses(src) {
  const [url, spare = ''] = src.split('#');
  if (!url.startsWith('https://') || !/^[\w-]+(\.[\w-]+)+(,[\w-]+(\.[\w-]+)+)*$/.test(spare)) return [src];
  const all = [url, ...spare.split(',').map(h => url.replace(/^https:\/\/[^/]+/, `https://${h}`))];
  return [...all.filter(u => !down(u)), ...all.filter(down)];
}
// Covers of people's own songs have no address, only a name that starts with ~. core/covers.js knows how to get them.
let named = { now: () => '', soon: async () => '' };
export const namedPictures = how => { named = how; };
/** The address that's most likely to work, for places that can't try twice, like the lock screen. */
export const bestPicture = src => (!src ? '' : src[0] === '~' ? named.now(src) : addresses(src)[0]);

const seen = img => { if (!img.isConnected) return true; const r = img.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
/** Loads a picture into an image. `gone` is called when no server has it. */
export function loadPicture(img, src, gone = () => {}) {
  if (src[0] === '~') return void named.soon(src, img).then(picture => (picture ? loadPicture(img, picture, gone) : gone()));
  const list = addresses(src);
  let i = 0, timer, looks = 0;
  const go = () => {
    clearTimeout(timer);
    img.src = list[i];
    if (i < list.length - 1) timer = setTimeout(slow, SLOW_MS);
  };
  const next = () => { if (list.length > 1) away.set(host(list[i]), Date.now()); if (++i < list.length) go(); else { clearTimeout(timer); gone(); } };
  // A server that doesn't answer at all would leave a hole for minutes. Pictures further down wait for you, that's fine.
  const slow = () => { if (img.complete) return; if (seen(img)) next(); else if (++looks < 3) timer = setTimeout(slow, SLOW_MS); };
  img.addEventListener('error', next);
  img.addEventListener('load', () => clearTimeout(timer));
  go();
}

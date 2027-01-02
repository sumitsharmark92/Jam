// Things in a list that wait until somebody is about to see them: a cover to fetch, a shelf to fill.
// Nobody watches them all the time. As long as anything at all is being watched for coming into view, also something that's put away,
// Chrome wakes the whole page for every picture the lights in a room make, and a phone's battery pays for it. So there's one look
// whenever something was scrolled or opened, and then it's over.
// Listens: view:change, tab:change, sheet:change
import { on } from './bus.js';

const kinds = [], GONE = 30000; // what was drawn and thrown away again is forgotten after half a minute
/** One kind of waiting. `root`: gives the box it scrolls in, `margin`: how near is near. Returns (element, then): `then` is called once. */
export function nearly({ root = () => null, margin = '200px' } = {}) {
  const waiting = new Map(); // element -> { then, since }
  kinds.push(() => {
    if (!waiting.size) return;
    const look = new IntersectionObserver(all => {
      look.disconnect();
      for (const { target, isIntersecting } of all) {
        const w = waiting.get(target);
        if (w && (isIntersecting || (!target.isConnected && performance.now() - w.since > GONE))) { waiting.delete(target); if (isIntersecting) w.then(); }
      }
    }, { root: root(), rootMargin: margin });
    for (const element of waiting.keys()) look.observe(element);
  });
  return (element, then) => { waiting.set(element, { then, since: performance.now() }); soon(); };
}
let timer = 0;
function soon() { timer ||= setTimeout(() => { timer = 0; for (const look of kinds) look(); }, 100); }
addEventListener('scroll', soon, { capture: true, passive: true });
addEventListener('resize', soon);
for (const what of ['view:change', 'tab:change', 'sheet:change']) on(what, () => { soon(); setTimeout(soon, 500); }); // (again when it has slid in)

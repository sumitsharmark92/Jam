// When somebody else's server is in trouble, asking it again and again helps nobody: people wait for answers that won't come, and
// it has even more to do. After a few failures in a row it's left alone for a while. Then one question goes through, to see
// whether it's back.
import { count, log } from './log.js';

const FAILURES = 5, REST_MS = 30000;
const MOST = 200;          // hosts remembered
const hosts = new Map();   // host -> { failed: how often in a row, until: when it may be asked again }

/** Runs `ask`, unless this host is being left alone. `trouble(error)`: is the host in trouble, or was it our question that was wrong? */
export async function carefully(host, ask, { trouble = () => true, rest = REST_MS } = {}) {
  const h = hosts.get(host) || { failed: 0, until: 0 }, now = performance.now();
  hosts.set(host, h);
  if (hosts.size > MOST) hosts.delete(hosts.keys().next().value);
  if (now < h.until) { count('not_asked', 1, { host }); throw Object.assign(new Error(`${host} is being left alone for a moment`), { resting: true }); }
  if (h.failed >= FAILURES) h.until = now + rest; // this one question goes through, and the others wait for how it ends
  const fine = () => { h.failed = 0; h.until = 0; };
  try {
    const answer = await ask();
    fine();
    return answer;
  } catch (e) {
    if (!trouble(e)) fine();
    else if (++h.failed >= FAILURES) {
      if (h.failed === FAILURES) log.warn('left_alone', { host, message: e.message });
      h.until = performance.now() + rest;
    }
    throw e;
  }
}

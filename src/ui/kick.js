// The kick of the song that's on, for everything that moves with it in the app: the row of people, the television, the dance floor.
// The browser plays the movement by itself. Here it only hears what it looks like and when the bar began, so a busy phone is never
// steps behind the others. What a kick is like was worked out for the first screen (src/front/clock.js draws the same curve itself).
export const EASE = 'cubic-bezier(.2, .8, .2, 1)';
const SETTLES = [[70, 1], [170, 0.72], [320, 0.44], [560, 0.2]]; // there within 70 ms, then it settles, and never swings past its rest
/** One bar as keyframes: hard on 1, softer on 3. `frame(k, half)` says what it looks like when the kick is felt with k (0 to 1). */
export const feel = (bar, frame) => [{ offset: 0, ...frame(0, 0) }, ...[1, 0.55].flatMap((hard, half) => [...SETTLES.map(([ms, k]) => ({ offset: half / 2 + Math.min(0.49, ms / bar), ...frame(hard * k, half) })), { offset: (half + 1) / 2, ...frame(0, half) }])];

const into = (v, of) => ((v % of) + of) % of;
/** Keeps up with the song. */
export function follow() {
  let b = { bpm: 92, at: 0, going: false, from: 0 };
  const bar = () => 240000 / b.bpm, now = () => b.at * 1000 + (b.going ? performance.now() - b.from : 0);
  return {
    bar, get going() { return b.going; },
    /** How fast it is, where it is and whether it goes, as engine/beat.js says it. True when everything has to be set anew. */
    take({ bpm = 92, at = 0, going = false }) {
      if (bpm === b.bpm && going === b.going && Math.abs(now() - at * 1000) < 40) return false; // still in step
      b = { bpm, at, going, from: performance.now() };
      return true;
    },
    /** When the bar that's on began, on the browser's own clock: the start of an animation. */
    began: () => performance.now() - into(now(), bar()),
    /** How long until the next beat, in ms; 0 when nothing plays, or when one has only just been. */
    wait() {
      if (!b.going) return 0;
      const one = bar() / 4, since = into(now(), one);
      return since < 50 ? 0 : one - since;
    },
  };
}

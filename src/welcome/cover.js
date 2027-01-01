// The colour of this page belongs to the song that's on. Here that's our own record (--live in ui/ground.css); once somebody has typed
// the code of a room, it's what plays there: the walls, the lines and the keys take the colour of that cover. (In the app: ui/art.js)
import { fromHue, strongest } from '../ui/light.js';

const known = new Map(); // a cover's address -> its colour, or '' when it has none (black and white) or can't be read
let worn = '';
async function colourOf(src) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  const strong = strongest(img);
  return strong ? fromHue(0.68, Math.max(0.13, strong[1] * 1.3), strong[0]) : ''; // as light as our own, so it reads just as well
}
/** The page puts on the colour of this cover; without one, its own again. */
export async function wear(src = '') {
  if (src === worn) return;
  worn = src;
  if (src && !known.has(src)) known.set(src, await colourOf(src).catch(() => ''));
  if (src !== worn) return; // another room by now
  const css = document.documentElement.style, colour = known.get(src);
  if (colour) css.setProperty('--live', colour); else css.removeProperty('--live');
}

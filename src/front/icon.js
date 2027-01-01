// OneMeet opened from an icon on an iPhone's Home Screen: there iOS stops the music between two songs once the phone is locked.
// In Safari it goes on. So before anything plays, one line says so, and a tap on it leads over.
import { isInstalled, isIOS } from '../utils/links.js';

export const fromIcon = isIOS && isInstalled();

/** Opens this same page in Safari. Where an iPhone doesn't know that way, its link is already copied. */
async function toSafari(say) {
  const link = location.href;
  let copied = false;
  navigator.clipboard?.writeText(link).then(() => { copied = true; }, () => {}); // (in the tap, or it isn't allowed)
  location.href = `x-safari-${link}`;
  await new Promise(done => { setTimeout(done, 1500); });
  if (!document.hidden) say(copied ? 'The link is copied. Paste it in Safari.' : `In Safari, type ${location.host}.`);
}
/** The line itself. `say(text)`: how whoever shows it says something else in its place. */
export function safariLine(say) {
  const line = document.createElement('button'), key = document.createElement('u');
  line.type = 'button';
  line.className = 'to-safari';
  key.textContent = 'Open in Safari.';
  line.append(key, ' A home-screen icon stops between songs.');
  line.addEventListener('click', () => toSafari(say));
  return line;
}

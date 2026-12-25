// A still picture of a room's hall for cards and bills, lit by what plays there.
import './hall-pic.css';
import { el } from './dom.js';
import { lightUp, paintCover } from './art.js';

/** `what`: { title, author, art } of the song, or { title } of a room without music. Colours the whole card, not just the picture. */
export function hallPic(what, { card = null, wide = false, big = false } = {}) {
  const c = el('span', 'cover'), box = el('span', `hall-pic${wide ? ' wide' : ''}`, el('i', 'photo'), el('i', 'tint'), c);
  box.setAttribute('aria-hidden', 'true');
  paintCover(c, what, { big, lazy: false });
  lightUp(card || box, what);
  return box;
}

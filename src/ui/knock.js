// Someone wants something from you: a face, one line and two buttons. One at a time, and it leaves by itself.
// knock({ who, text, yes, no, ms }) resolves with 'yes', 'no' or 'late'. The yes comes from inside the tap, so it may start sound.
import './knock.css';
import { btn, el } from './dom.js';
import { face } from './faces.js';

let last = Promise.resolve();
const box = el('div', 'knocks');
box.setAttribute('role', 'status');
document.body.append(box);
export function knock({ who, text, yes = 'Yes', no = 'Not now', ms = 30000, onYes = () => {} }) {
  const turn = last.then(() => new Promise(done => {
    const end = answer => { clearTimeout(timer); card.remove(); document.body.classList.toggle('asked', !!box.firstChild); done(answer); };
    const card = el('div', 'knock fresh', face(who, 40), el('p', 'grow', el('b', null, who.name), ` ${text}`),
      el('span', 'row', btn('btn small quiet', no, () => end('no')), btn('btn small primary', yes, () => { onYes(); end('yes'); })));
    const timer = setTimeout(() => end('late'), ms);
    // It came up under a finger that was after something else: that tap isn't a yes. Counted from the first picture that shows it, because
    // behind another app or on a locked phone nothing is drawn: it slides in when you're back.
    requestAnimationFrame(() => setTimeout(() => card.classList.remove('fresh'), 450));
    (([...document.querySelectorAll('dialog[open]')].pop()) || box).append(card);
    document.body.classList.toggle('asked', !!box.firstChild); // a short message makes room for it
  }));
  last = turn.catch(() => {});
  return turn;
}

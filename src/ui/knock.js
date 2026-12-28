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
    const end = answer => { clearTimeout(timer); card.remove(); done(answer); };
    const card = el('div', 'knock fresh', face(who, 40), el('p', 'grow', el('b', null, who.name), ` ${text}`),
      el('span', 'row', btn('btn small quiet', no, () => end('no')), btn('btn small primary', yes, () => { onYes(); end('yes'); })));
    const timer = setTimeout(() => end('late'), ms);
    setTimeout(() => card.classList.remove('fresh'), 450); // it came up under a finger that was after something else: that tap isn't a yes
    (([...document.querySelectorAll('dialog[open]')].pop()) || box).append(card);
  }));
  last = turn.catch(() => {});
  return turn;
}

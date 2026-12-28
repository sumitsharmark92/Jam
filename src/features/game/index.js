// Guess the song. Tap one of four answers, or type the song or artist. The clip plays for everyone at once, and everybody's bar
// of light in the room grows with their points (features/row).
// Listens: render, tick, chat:message, room:entering
import './game.css';
import { $, $$, btn, confirmDialog, el, icon, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, can } from '../../core/state.js';
import { ask, reply } from '../../core/socket.js';
import { serverNow } from '../../core/clock.js';
import { closeSheet, go, phone } from '../../core/views.js';
import { face } from '../../ui/faces.js';
import { calm, celebrate } from '../../ui/effects.js';
import { toast } from '../../ui/toast.js';
import { changed } from '../../utils/changed.js';
import { showTab } from '../shell/index.js';

let source = { query: 'Trending' }, mode = 'tap', last = null, picked = null, round = 0;
const press = (group, b) => $$(`${group} button`).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
$('#gameChips').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { press('#gameChips', b); $('#gameQuery').value = ''; source = b.dataset.source ? { source: 'room' } : { query: b.dataset.q }; } });
$('#gameQuery').addEventListener('input', () => { if ($('#gameQuery').value.trim()) press('#gameChips', null); });
$('#gameMode').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { mode = b.dataset.v; press('#gameMode', b); $('#gameClueBox').hidden = mode !== 'type'; } });

async function start() {
  const typed = $('#gameQuery').value.trim(), b = $('#gameStart');
  b.disabled = true; setText(b, 'Finding songs…');
  const r = await ask('game:start', { ...(typed ? { query: typed } : source), mode, rounds: Number($('#gameRounds').value), seconds: Number($('#gameSeconds').value), difficulty: $('#gameDifficulty').value });
  b.disabled = false; setText(b, 'Start the game');
  if (!r?.ok) toast(r?.error || 'Couldn’t start the game.', { ms: 5000 });
}
$('#gameStart').onclick = start;
$('#gameAgain').onclick = start;
$('#gameStop').onclick = async () => { if (await confirmDialog({ title: 'End the game?', text: 'Scores so far are final.', yes: 'End game', danger: true })) ask('game:stop').then(reply); };
$('#gameClose').onclick = () => ask('game:close').then(reply);

async function answer(i) {
  if (picked !== null) return;
  picked = i;
  drawChoices(S.room.game);
  const r = await ask('game:answer', { round: S.room.game.round, choice: i });
  if (!r?.ok) { setText($('#gSay'), r?.error || ''); return; }
  setText($('#gSay'), r.correct ? `Right! +${r.points}${r.first ? ', first to get it' : ''}${r.streak > 1 ? `, ${r.streak} in a row` : ''}` : 'Not that one');
}
function drawChoices(g) {
  const show = g.mode === 'tap' && g.choices;
  if (!show) return $('#gChoices').replaceChildren();
  if (!changed('choices', [g.round, g.status, picked, g.correct])) return;
  $('#gChoices').replaceChildren(...g.choices.map((c, i) => {
    const right = g.correct === i, wrong = g.correct !== null && picked === i && !right, b = btn(`${picked === i ? 'picked ' : ''}${right ? 'right' : wrong ? 'wrong' : ''}`, '', () => answer(i));
    b.append(el('b', null, c.title), el('span', 'cut', c.author));
    if (right || wrong) b.append(el('i', 'mark', icon(right ? 'check' : 'x')));
    b.disabled = picked !== null || g.status !== 'round';
    return b;
  }));
}
$('#gForm').addEventListener('submit', async e => {
  e.preventDefault();
  const text = $('#gInput').value.trim();
  if (!text) return;
  $('#gInput').value = '';
  const r = await ask('chat:send', { text, cid: `g${Date.now().toString(36)}` });
  setText($('#gSay'), r?.guessed ? 'You got it!' : r?.ok ? `Not “${text}”` : r?.retryAfter ? 'Slow down a little' : r?.error || '');
});

function draw() {
  const g = S.room.game, status = g?.status || null, live = !!g && status !== 'loading', over = status === 'over', starter = can('games');
  if (live && !$('#gameSetup').hidden) { $('#gameSetup').hidden = true; $('#moreBox').hidden = false; } // set up and running: the score stands over the rest
  $('#gameLive').hidden = !live;
  if (status === 'loading') { $('#gameStart').disabled = true; setText($('#gameStart'), 'Finding songs…'); } else if (!g) { $('#gameStart').disabled = false; setText($('#gameStart'), 'Start the game'); }
  $('#playDot').hidden = !live || over;
  if (status === 'loading') { setText($('#gRound'), 'Guess the song'); setText($('#gLabel'), 'Finding songs…'); $('#gClock').hidden = true; $('#gAnswer').hidden = $('#gHint').hidden = $('#gForm').hidden = true; $('#gChoices').replaceChildren(); setText($('#gSay'), ''); }
  if (!live) { last = status; return; }

  const fresh = status === 'round' && (last !== 'round' || round !== g.round);
  round = g.round;
  if (status === 'round' && [null, 'loading', 'over'].includes(last)) { go('room'); if (phone.matches) closeSheet(); else showTab('play'); } // everyone jumps to the game
  if (fresh) { picked = null; setText($('#gSay'), ''); $('#gInput').value = ''; if (g.mode === 'type' && !phone.matches) setTimeout(() => $('#gInput').focus({ preventScroll: true }), 60); }
  setText($('#gRound'), `Round ${g.round} of ${g.total}`);
  setText($('#gLabel'), g.label || '');
  const reveal = status === 'reveal';
  $('#gClock').hidden = reveal;
  $('#gAnswer').hidden = !reveal;
  $('#gHint').hidden = !g.hint;
  setText($('#gHint'), g.hint || '');
  $('#gForm').hidden = g.mode !== 'type' || status !== 'round' || g.guessed.includes(S.myPid);
  drawChoices(g);
  if (reveal && g.answer) {
    setText($('#gTitle'), g.answer.title);
    setText($('#gBy'), g.answer.author);
    const names = g.scores.filter(s => g.guessed.includes(s.pid)).map(s => (s.pid === S.myPid ? 'you' : s.name));
    setText($('#gWho'), names.length ? `Got it: ${names.join(', ')}` : 'Nobody got this one');
  }

  // Scores
  setText($('#gameLiveTitle'), over ? 'Final scores' : 'Scores');
  $('#gameStop').hidden = over || !starter;
  $('#gameOver').hidden = !over;
  $('#gameAgain').hidden = $('#gameClose').hidden = !starter;
  if (changed('scores', [g.scores, g.guessed, g.answered, status])) $('#scores').replaceChildren(...g.scores.map(s => {
    const u = S.room.users.find(x => x.pid === s.pid) || s;
    const li = el('li', s.pid === S.myPid ? 'me' : '', face(u, 30), el('span', 'grow cut', s.name), status === 'round' && g.guessed.includes(s.pid) ? el('span', 'ok', 'Got it') : status === 'round' && g.answered.includes(s.pid) ? el('span', 'muted', 'Answered') : s.streak > 1 ? el('span', 'ok', `${s.streak} in a row`) : null, el('b', 'num', String(s.points)));
    return li;
  }));
  if (over) {
    const top = g.scores[0], fast = g.scores.filter(s => s.fastest != null).sort((a, b) => a.fastest - b.fastest)[0];
    setText($('#gameSummary'), top?.points ? `${top.name} wins.${fast ? ` Fastest answer: ${fast.name}, ${fast.fastest} s.` : ''}` : 'Nobody scored this time.');
    if (last && last !== 'over') { if (top?.points) celebrate(); showTab('play'); }
  }
  last = status;
}
on('render', draw);
on('tick', () => {
  const g = S.room?.game;
  if (g?.status !== 'round' || !g.endsAt) return;
  const left = Math.max(0, Math.min(g.seconds, (g.endsAt - serverNow()) / 1000)), whole = String(Math.ceil(left)), count = $('#gCount');
  if (left > 0 && left <= 5 && count.textContent !== whole && !calm()) count.animate([{ transform: 'scale(1.14)' }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2, .9, .25, 1)' });
  setText(count, whole);
  $('#gBar').style.transform = `scaleX(${(left / g.seconds).toFixed(3)})`;
});
on('chat:message', ({ m }) => { if (S.room?.game?.mode === 'type' && S.room.game.status === 'round' && m.system && m.kind === 'win') setText($('#gSay'), m.text); });
on('room:entering', () => { last = null; picked = null; });

// Reporting a message, a person or a room, and blocking people.
// Listens: report:open ({ kind, id, user, name, text, old }), account:in, blocked:change
import './safety.css';
import { $, confirmDialog, dialogSetup, el, setText } from '../../ui/dom.js';
import { emit, on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { api } from '../../core/account.js';
import { ask, socket } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { block } from '../account/index.js';

const REASONS = [['rude', 'Bullying or insults'], ['spam', 'Spam or a scam'], ['hate', 'Hate'], ['sexual', 'Sexual content'], ['child', 'A child is in danger'], ['violence', 'Threats or violence'], ['other', 'Something else']];

// ---------- blocking ----------
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
/** Have I blocked this person? `u` is anyone with a user ID: from the room, a message, the history. */
export const isBlocked = u => !!u?.user && !!S.account?.blocked?.some(b => same(b.user, u.user));
export const pidBlocked = pid => isBlocked(S.room?.users.find(u => u.pid === pid));
/** The live server keeps people I've blocked out of the rooms I start. */
const tell = () => { if (S.account && socket.connected && !S.offline) socket.emit('me:blocks', S.account.blocked.map(b => b.user)); };
socket.on('hello', tell);
on('account:in', () => setTimeout(tell, 1500));
on('blocked:change', tell);
on('account:change', () => { if (S.account?.ready) tell(); });

async function blockAsk(u) {
  const mine = S.isCtl && u.role === 'member' && u.id;
  if (!(await confirmDialog({ title: `Block ${u.name}?`, text: `You won’t see what they write, and they can’t join rooms you start.${mine ? ' They’ll be removed from this room.' : ''} They aren’t told.`, yes: 'Block', danger: true }))) return;
  if (await block(u) && mine) ask('user:kick', { id: u.id });
}
/** For a person's menu: report and block, or nothing when this site has no accounts. */
export function safetyItems(u) {
  if (!S.account || S.offline || !u.user || same(u.user, S.account.user)) return [];
  return ['-', { label: 'Report', icon: 'flag', run: () => emit('report:open', { kind: 'person', id: u.id, user: u.user, name: u.name }) },
    isBlocked(u) ? { label: 'Unblock', icon: 'block', run: () => block(u, false) } : { label: 'Block', icon: 'block', danger: true, run: () => blockAsk(u) }];
}

// ---------- reporting ----------
const dialog = dialogSetup($('#reportDialog'));
let what = null;
$('#reportReasons').append(...REASONS.map(([id, label]) => { const i = el('input'); i.type = 'radio'; i.name = 'reason'; i.value = id; i.required = true; return el('label', 'choice', i, el('span', null, label)); }));
const danger = 'If someone is in danger right now, call the police first. In India that’s 112.';
function where() {
  const r = $('#reportForm').elements.reason.value;
  setText($('#reportWhere'), ['child', 'violence'].includes(r) ? danger : `The person who runs Humtaal sees this${what?.kind === 'message' ? ', with the message and the few before it' : what?.kind === 'person' ? ', with their last few messages here' : ', with the room’s last few messages'}. ${what?.name && what.kind !== 'room' ? `${what.name} isn’t told.` : 'Nobody in the room is told.'}`);
}
$('#reportForm').addEventListener('change', where);
on('report:open', w => {
  what = w;
  $('#reportForm').reset();
  setText($('#reportTitle'), w.kind === 'message' ? 'Report a message' : w.kind === 'person' ? `Report ${w.name}` : 'Report this room');
  $('#reportQuote').hidden = !w.text;
  setText($('#reportQuote'), w.text || '');
  const canBlock = w.kind !== 'room' && !!w.user && !isBlocked(w);
  $('#reportBlockRow').hidden = !canBlock;
  setText($('#reportBlockName'), canBlock ? `Block ${w.name} too` : '');
  setText($('#reportError'), '');
  where();
  dialog.showModal();
});
$('#reportForm').addEventListener('submit', async e => {
  e.preventDefault();
  const reason = $('#reportForm').elements.reason.value, note = $('#reportNote').value.trim(), w = what;
  if (!reason) return setText($('#reportError'), 'Pick what’s wrong.');
  $('#reportSend').disabled = true;
  const r = w.old ? await api('report', { message_id: w.id, reason, note }) : await ask('report', { kind: w.kind, id: w.id, reason, note });
  $('#reportSend').disabled = false;
  if (!r?.ok) return setText($('#reportError'), r?.error || 'Couldn’t send that. Try again.');
  dialog.close();
  if ($('#reportBlock').checked && w.user) await block(w);
  toast('Thanks. Your report was sent.', { ms: 4500 });
});

// Inviting friends: a QR code, the link (through the phone's own share sheet) and the code.
// Listens: invite:open
import './invite.css';
import { renderSVG } from 'uqr';
import { $, btn, dialogSetup, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, waiting } from '../../core/state.js';
import { toast } from '../../ui/toast.js';
import { needName } from '../me/index.js';
import { when } from '../party/when.js';
import { face } from '../../ui/faces.js';
import { friendsOnline, invite } from '../friends/index.js';

const dialog = dialogSetup($('#inviteDialog'));
/** A party's link carries its time and name, so it still works if the server forgets the room before then. */
export const inviteLink = ({ short = false, guest = false } = {}) => `${location.origin}/r/${S.roomCode}${guest ? '?guest=1' : S.room?.plan && !short ? `?${S.room.plan.link}` : ''}`;
let guests = false; // the link in the dialog is for people who only add songs
/** A QR code as an SVG element. ecc: how much damage it survives; codes with a lot in them use 'L' to stay readable. */
export function qr(text, ecc = 'M') {
  const doc = new DOMParser().parseFromString(renderSVG(text, { border: 0, ecc }), 'image/svg+xml');
  return document.importNode(doc.documentElement, true);
}
export async function copyLink() {
  const link = inviteLink({ guest: guests });
  try { await navigator.clipboard.writeText(link); } catch {
    const t = document.createElement('textarea');
    t.value = link; (dialog.open ? dialog : document.body).append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast('Link copied');
}
/** Two sorts of invite: listen too, or (at a party with one speaker) only add songs and vote. */
function kind(guest) {
  guests = guest;
  document.querySelectorAll('#inviteKind button').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.v === 'guest') === guest)));
  $('#inviteQr').replaceChildren(qr(inviteLink({ short: true, guest })));
  setText($('#inviteNote'), waiting() ? `${when(S.room.plan.at)}. Send the link, and friends can say they’re coming.`
    : guest ? 'For people here with you: they add songs and vote, and their phones stay silent.' : 'Scan it, send the link, or read out the code.');
}
$('#inviteKind').onclick = e => { const b = e.target.closest('button'); if (b) kind(b.dataset.v === 'guest'); };
function open() {
  if (!S.roomCode) return;
  if (S.offline) return emit('offline:add'); // no link works here: friends are scanned in
  needName('Friends will see this name when they join.', () => {
    $('#inviteKind').hidden = waiting();
    kind(false);
    $('#inviteFriends').replaceChildren(...friendsOnline().filter(f => !S.room.users.some(u => u.pid === f.pid)).slice(0, 6).map(f => {
      const b = btn('btn small', f.name, async () => { b.disabled = true; await invite(f); });
      b.prepend(face(f, 26));
      return b;
    }));
    $('#inviteCode').textContent = S.roomCode;
    $('#inviteShare').hidden = !navigator.share;
    dialog.showModal();
  });
}
on('invite:open', open);
$('#inviteBtn').onclick = open;
$('#inviteCopy').onclick = copyLink;
$('#inviteShare').onclick = async () => {
  try { await navigator.share({ title: S.room.name, text: waiting() ? `${S.room.name}: ${when(S.room.plan.at)}. Are you coming?` : `Listen with me on Humtaal. Room code ${S.roomCode}`, url: inviteLink({ guest: guests }) }); dialog.close(); } catch (e) { if (e.name !== 'AbortError') copyLink(); }
};

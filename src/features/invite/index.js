// Inviting friends: a QR code, the link (through the phone's own share sheet) and the code.
// Listens: invite:open
import './invite.css';
import { renderSVG } from 'uqr';
import { $, dialogSetup } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { toast } from '../../ui/toast.js';
import { needName } from '../me/index.js';

const dialog = dialogSetup($('#inviteDialog'));
export const inviteLink = () => `${location.origin}/r/${S.roomCode}`;
/** A QR code as an SVG element. */
export function qr(text) {
  const doc = new DOMParser().parseFromString(renderSVG(text, { border: 0, ecc: 'M' }), 'image/svg+xml');
  return document.importNode(doc.documentElement, true);
}
export async function copyLink() {
  const link = inviteLink();
  try { await navigator.clipboard.writeText(link); } catch {
    const t = document.createElement('textarea');
    t.value = link; (dialog.open ? dialog : document.body).append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast('Link copied');
}
function open() {
  if (!S.roomCode) return;
  needName('Friends will see this name when they join.', () => {
    $('#inviteQr').replaceChildren(qr(inviteLink()));
    $('#inviteCode').textContent = S.roomCode;
    $('#inviteShare').hidden = !navigator.share;
    dialog.showModal();
  });
}
on('invite:open', open);
$('#inviteBtn').onclick = open;
$('#inviteCopy').onclick = copyLink;
$('#inviteShare').onclick = async () => {
  try { await navigator.share({ title: S.room.name, text: `Listen with me on JamRoom. Room code ${S.roomCode}`, url: inviteLink() }); dialog.close(); } catch (e) { if (e.name !== 'AbortError') copyLink(); }
};

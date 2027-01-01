// Inviting friends: their app with one tap (WhatsApp, Instagram and others), the link, a QR code and the room's code.
// Listens: invite:open
import './invite.css';
import { renderSVG } from 'uqr';
import { $, btn, dialogSetup, el, icon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S, waiting } from '../../core/state.js';
import { toast } from '../../ui/toast.js';
import { isAndroid, isIOS, isPhone } from '../../utils/links.js';
import { needName } from '../me/index.js';
import { when } from '../party/when.js';
import { face } from '../../ui/faces.js';
import { friendsOnline, invite } from '../friends/index.js';
import { songWord } from '../../../shared/invite.js';

const dialog = dialogSetup($('#inviteDialog'));
/** A party's link carries its time and name, so it still works if the server forgets the room before then. Any other link carries
 *  the song that's on: if nothing plays when a friend gets there, it's the one they hear. */
export function inviteLink({ short = false, guest = false } = {}) {
  const song = songWord(S.room?.media), more = guest ? 'guest=1' : short ? '' : S.room?.plan ? S.room.plan.link : song && `song=${song}`;
  return `${location.origin}/r/${S.roomCode}${more ? `?${more}` : ''}`;
}
let guests = false; // the link in the dialog is for people who only add songs
/** A QR code as an SVG element. ecc: how much damage it survives; codes with a lot in them use 'L' to stay readable. */
export function qr(text, ecc = 'M') {
  const doc = new DOMParser().parseFromString(renderSVG(text, { border: 0, ecc }), 'image/svg+xml');
  return document.importNode(doc.documentElement, true);
}
export async function copyLink(said = 'Link copied') {
  const link = inviteLink({ guest: guests });
  try { await navigator.clipboard.writeText(link); } catch {
    const t = document.createElement('textarea');
    t.value = link; (dialog.open ? dialog : document.body).append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast(said, { ms: said.length > 20 ? 7000 : undefined });
}

// ---------- straight into an app ----------
const words = () => (waiting() ? `${S.room.name}: ${when(S.room.plan.at)}. Are you coming?`
  : guests ? `Add songs to ${S.room.name} on OneMeet. Tap the link and type any name.` : 'Listen to music with me on OneMeet. Tap the link, type any name, and you’re in.');
const enc = encodeURIComponent;
/** Instagram takes no text from a website, on Android at least. So the link is copied, and its messages open. */
const instagram = text => (isIOS ? `instagram://sharesheet?text=${enc(text)}`
  : isAndroid ? 'intent://direct-inbox#Intent;scheme=instagram;package=com.instagram.android;end' : 'https://www.instagram.com/direct/inbox/');
const APPS = [
  { id: 'whatsapp', name: 'WhatsApp', to: (text, link) => `https://wa.me/?text=${enc(`${text}\n${link}`)}` },
  { id: 'instagram', name: 'Instagram', to: (text, link) => instagram(`${text}\n${link}`), run: () => copyLink(isIOS ? 'Pick who gets it. The link is copied too, in case it’s missing.' : 'Link copied. Open a chat and paste it.') },
  { id: 'telegram', name: 'Telegram', to: (text, link) => `https://t.me/share/url?url=${enc(link)}&text=${enc(text)}` },
  { id: 'sms', name: 'Messages', icon: 'chat', on: isPhone, to: (text, link) => `sms:?&body=${enc(`${text}\n${link}`)}` },
  { id: 'mail', name: 'Email', icon: 'mail', to: (text, link) => `mailto:?subject=${enc(S.room.name)}&body=${enc(`${text}\n${link}`)}` },
];
/** Real links, so a long press or a right click works on them as well. Each one opens its app, and there you pick who gets it. */
function drawApps() {
  const link = inviteLink({ guest: guests }), text = words();
  const app = (tag, a) => { const x = el(tag, 'invite-app', el('span', `disc ${a.id}`, icon(a.icon || a.id)), el('span', null, a.name)); x.dataset.app = a.id; return x; };
  $('#inviteApps').replaceChildren(...APPS.filter(a => a.on !== false).map(a => {
    const x = app('a', a);
    x.href = a.to(text, link);
    if (x.href.startsWith('https:')) { x.target = '_blank'; x.rel = 'noopener'; }
    if (a.run) x.addEventListener('click', a.run);
    return x;
  }));
  if (!navigator.share) return;
  const more = app('button', { id: 'more', name: 'More', icon: 'share' });
  more.type = 'button';
  more.onclick = async () => { try { await navigator.share({ title: S.room.name, text, url: link }); dialog.close(); } catch (e) { if (e.name !== 'AbortError') copyLink(); } };
  $('#inviteApps').append(more);
}
/** Two sorts of invite: listen too, or (at a party with one speaker) only add songs and vote. */
function kind(guest) {
  guests = guest;
  document.querySelectorAll('#inviteKind button').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.v === 'guest') === guest)));
  $('#inviteQr').replaceChildren(qr(inviteLink({ short: true, guest })));
  setText($('#inviteNote'), waiting() ? `${when(S.room.plan.at)}. Send the link, and friends can say they’re coming.`
    : guest ? 'For people here with you: they add songs and vote, and their phones stay silent.'
      : S.room.settings.perms.play === 'everyone' ? 'Friends tap the link, type any name, and they’re in. They can play, pause and change songs too.' : 'Friends tap the link, type any name, and they’re in.');
  drawApps();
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
    dialog.showModal();
  });
}
on('invite:open', open);
$('#inviteBtn').onclick = open;
$('#inviteCopy').onclick = () => copyLink();

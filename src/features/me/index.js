// You: name, face, and everything about your account: history, password, blocked people, your data, signing out.
// On a site without accounts: a name, a face, and optional Google sign-in.
// Sends: me:change, me:signedin, account:open, account:security, account:blocked, history:open, admin:open. Listens: me:open ({ why, then })
import './me.css';
import { $, btn, confirmDialog, dialogSetup, el, icon, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { ask } from '../../core/socket.js';
import { configReady } from '../../core/config.js';
import { colourOf, FACES, face, faceName, lookOf } from '../../ui/faces.js';
import { toast } from '../../ui/toast.js';
import { clientId, store } from '../../utils/storage.js';
import { clearSongs } from '../library/files-db.js';
import { deleteRemoteLibrary, saveLibraryNow, wipeLibrary } from '../library/store.js';
import { accountsOn, api, mayJoin, saveMe, signOut, signedIn } from '../../core/account.js';
import { deleteAccount } from '../account/index.js';
import { deleteEverything } from '../mydata/index.js';

const dialog = dialogSetup($('#meDialog'));
let picked = '', then = null;

/** Changes your name or face here and, when you're in one, in the room. */
export function setMe({ name, face: f }) {
  if (name !== undefined) { S.myName = name.trim().slice(0, 24); store.set('jam:name', S.myName); if (S.myName && window.chrome) navigator.storage?.persist?.().catch(() => {}); } // (asks Chrome not to clear it when space runs out. Firefox would put a question to people, so it isn't asked there)
  if (f !== undefined) { S.myFace = f; store.set('jam:face', f); }
  if (S.roomCode) ask('me:update', { name: S.myName || undefined, face: S.myFace });
  if (signedIn()) saveMe({ ...(S.myName ? { name: S.myName } : {}), face: S.myFace }).then(r => {
    if (r.ok) return;
    toast(r.error);
    if (r.reason === 'name' && S.account?.name) setMe({ name: S.account.name }); // back to the one that's allowed
  });
  emit('me:change');
}
function preview() {
  const { photo } = S.profile || {};
  $('#mePreview').hidden = !photo || !!picked;
  if (photo && !picked) $('#mePreview').replaceChildren(face({ name: S.profile.name, photo, pid: S.myPid }, 72));
  document.querySelectorAll('#faceGrid button').forEach(b => { const on_ = b.dataset.face === picked; b.setAttribute('aria-checked', String(on_)); b.tabIndex = on_ || (!FACES.includes(picked) && b.dataset.face === FACES[0]) ? 0 : -1; });
}
$('#faceGrid').append(...FACES.map(f => {
  const b = btn('', '', () => { picked = f; preview(); }, { aria: faceName(f) });
  b.dataset.face = f;
  b.setAttribute('role', 'radio');
  b.style.setProperty('--fc', colourOf({ face: f }));
  b.style.backgroundImage = `url(/stage/bar-${lookOf({ face: f }) + 1}.webp)`;
  return b;
}));
/** Everybody has a light from the start, the same one everywhere, until they pick another. */
if (!FACES.includes(S.myFace) && !S.profile?.photo) { S.myFace = FACES[lookOf(S.myFace ? { face: S.myFace } : { pid: clientId })]; store.set('jam:face', S.myFace); }
/** The night around the page takes a little of your colour, and of a friend's across from it. Red, orange and white would only
 *  make it brown, so there it's violet and blue. */
const LAMPS = [['#ff2fb0', '#3d74ff'], ['#1fc58a', '#3d74ff'], ['#8f4dff', '#3d74ff'], ['#8f4dff', '#1fcbff'], ['#a05cff', '#1fcbff'], ['#3d74ff', '#c04dff'], ['#5b6cff', '#1fcbff'], ['#1fcbff', '#a05cff']];
const glow = () => { const [me, with_] = LAMPS[lookOf({ face: S.myFace, pid: S.myPid || clientId })]; document.documentElement.style.setProperty('--me', me); document.documentElement.style.setProperty('--with', with_); };
glow();
on('me:change', glow);
$('#faceGrid').addEventListener('keydown', e => {
  const all = [...$('#faceGrid').children], i = all.indexOf(document.activeElement);
  const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  const b = all[(to + all.length) % all.length];
  b.click(); b.focus();
});
$('#meName').addEventListener('input', preview);

function draw() {
  const signed = !!S.profile;
  $('#meNameField').hidden = signed;
  $('#meSigned').hidden = !signed;
  $('#meAccount').hidden = !signed;
  $('#googleBox').hidden = signed || !S.config.googleClientId || accountsOn();
  if (signed) setText($('#meSignedName'), S.profile.name);
  drawAccount();
}
const row = (ic, name, line, run, cls = '') => el('li', `row-item ${cls}`.trim(), icon(ic), el('span', 'grow', el('b', null, name), line && el('span', null, line)), btn('hit', '', run, { aria: name }));
function drawAccount() {
  const a = S.account, blocked = a?.blocked?.length || 0;
  $('#meUser').hidden = $('#meRows').hidden = $('#exportBtn').hidden = !a;
  setText($('#wipeBtn'), a ? 'Delete my account' : 'Delete my data');
  if (!a) return;
  setText($('#meUser'), `Your user ID is ${a.user}`);
  setText($('#meDataText'), 'Your account keeps your name, figure and library, and one year of the rooms you’ve been in, with their chats and songs. Then it’s deleted. Songs from this phone stay on this phone.');
  const then_ = event => () => { dialog.close(); emit(event); };
  $('#meRows').replaceChildren(...[
    a.admin && row('shield', 'Admin', a.reports ? (a.reports === 1 ? '1 report is waiting' : `${a.reports} reports are waiting`) : 'People, rooms and reports', then_('admin:open'), a.reports ? 'new' : ''),
    row('clock', 'History', 'Your rooms, chats and songs from the last year', then_('history:open')),
    row('key', 'Password and sign-in', a.ready && !a.code ? 'You have no recovery code yet' : 'Change it, or get a new recovery code', then_('account:security')),
    row('block', 'Blocked people', blocked ? (blocked === 1 ? '1 person' : `${blocked} people`) : 'Nobody', then_('account:blocked')),
    row('leave', 'Sign out', 'Your library stays in your account', leave),
  ].filter(Boolean));
}
on('account:change', () => { if (dialog.open) draw(); });
/** Signs out here. What belongs to the account leaves this device with it. */
async function leave() {
  dialog.close();
  if (S.roomCode && !(await confirmDialog({ title: 'Sign out?', text: 'You’ll leave the room.', yes: 'Sign out' }))) return;
  if (S.roomCode) emit('room:leave');
  await saveLibraryNow();
  await signOut();
  forgetMe();
  toast('Signed out');
}
/** Clears everything of yours from this device, but not its own settings (volume, motion). */
function forgetMe() {
  wipeLibrary();
  S.myName = ''; S.myFace = '';
  for (const k of ['name', 'face', 'friends', 'parties', 'recent', 'searches', 'cid', 'owner']) store.del(`jam:${k}`);
  sessionStorage.removeItem('jam:in');
  emit('me:change'); emit('friends:change'); emit('parties:change');
}
function open({ why = '', then: next = null } = {}) {
  then = next;
  picked = S.profile?.photo && !S.myFace ? '' : FACES[lookOf({ face: S.myFace, pid: S.myPid || clientId })];
  $('#meName').value = S.myName;
  $('#meWhy').hidden = !why;
  setText($('#meWhy'), why);
  draw(); preview();
  if (!dialog.open) dialog.showModal();
  if (!S.profile && !S.myName) $('#meName').focus();
}
on('me:open', o => (mayJoin() ? open(o) : emit('account:open', {})));
/** Makes sure friends will see a real name before doing something with them. `guest`: a name is enough, no account needed. */
export function needName(why, next, { guest = false } = {}) {
  if (!guest && !mayJoin()) return emit('account:open', { then: next });
  if (S.myName || S.profile) next(); else open({ why, then: next });
}
dialog.addEventListener('close', () => { setTimeout(() => { if (then && !dialog.open) { then = null; emit('room:error', { message: '', reason: 'cancelled' }); } }); }); // they didn't say who they are
$('#meForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('#meName').value.trim();
  if (!S.profile && !name) { $('#meName').focus(); return toast('Type a name first.'); }
  setMe({ name: S.profile ? undefined : name, face: picked });
  dialog.close();
  const next = then;
  then = null;
  next?.();
});

// ---------- Google (only when the server has GOOGLE_CLIENT_ID) ----------
configReady.then(c => {
  if (!c.googleClientId) return;
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client';
  s.async = true;
  s.onload = () => {
    window.google.accounts.id.initialize({
      client_id: c.googleClientId,
      callback: async ({ credential }) => {
        const r = await ask('auth:google', { credential });
        if (!r?.ok) return toast(r?.error || 'Couldn’t sign in with Google.');
        S.session = r.session; S.profile = r.profile;
        store.set('jam:session', S.session); store.set('jam:profile', JSON.stringify(S.profile));
        draw(); preview();
        emit('me:change'); emit('me:signedin');
        toast(`Signed in as ${S.profile.name}`);
      },
    });
    window.google.accounts.id.renderButton($('#googleBtn'), { theme: 'filled_black', shape: 'pill', text: 'continue_with', size: 'large' });
  };
  document.head.append(s);
});
$('#signOutBtn').onclick = () => {
  S.session = ''; S.profile = null;
  store.del('jam:session'); store.del('jam:profile');
  try { window.google.accounts.id.disableAutoSelect(); } catch { /* not loaded */ }
  draw(); preview(); emit('me:change');
  toast('Signed out');
};
$('#exportBtn').onclick = async () => {
  $('#exportBtn').disabled = true;
  const r = await api('export');
  $('#exportBtn').disabled = false;
  if (!r.ok) return toast(r.error);
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' }));
  a.download = `humtaal-${S.account.user}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
$('#dataBtn').onclick = () => { dialog.close(); emit('data:open'); };
$('#wipeBtn').onclick = async () => {
  if (signedIn()) {
    dialog.close();
    if (!(await deleteAccount())) return;
    await clearSongs().catch(() => {});
    forgetMe();
    return toast('Your account is deleted.', { ms: 6000 });
  }
  await deleteRemoteLibrary();
  if (!(await deleteEverything())) return;
  location.href = '/';
};

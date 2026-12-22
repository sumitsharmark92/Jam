// You: name, face, optional Google sign-in, and deleting your data.
// Sends: me:change, me:signedin. Listens: me:open ({ why, then })
import './me.css';
import { $, btn, confirmDialog, dialogSetup, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { ask } from '../../core/socket.js';
import { configReady } from '../../core/config.js';
import { FACES, face } from '../../ui/faces.js';
import { toast } from '../../ui/toast.js';
import { store } from '../../utils/storage.js';
import { clearSongs } from '../library/files-db.js';
import { deleteRemoteLibrary, wipeLibrary } from '../library/store.js';

const dialog = dialogSetup($('#meDialog'));
let picked = S.myFace, then = null;

/** Changes your name or face here and, when you're in one, in the room. */
export function setMe({ name, face: f }) {
  if (name !== undefined) { S.myName = name.trim().slice(0, 24); store.set('jam:name', S.myName); }
  if (f !== undefined) { S.myFace = f; store.set('jam:face', f); }
  if (S.roomCode) ask('me:update', { name: S.myName || undefined, face: S.myFace });
  emit('me:change');
}
function preview() {
  $('#mePreview').replaceChildren(face({ name: S.profile?.name || $('#meName').value || '?', face: picked, photo: picked ? '' : S.profile?.photo, pid: S.myPid }, 64));
  document.querySelectorAll('#faceGrid button').forEach(b => { const on_ = (b.dataset.face || '') === picked; b.setAttribute('aria-checked', String(on_)); b.tabIndex = on_ ? 0 : -1; });
}
$('#faceGrid').append(...['', ...FACES].map(f => {
  const b = btn('', f || 'Aa', () => { picked = f; preview(); }, { aria: f ? `Face ${f}` : 'My first letter' });
  b.dataset.face = f;
  b.setAttribute('role', 'radio');
  if (!f) b.style.fontSize = '1rem';
  return b;
}));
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
  $('#googleBox').hidden = signed || !S.config.googleClientId;
  if (signed) setText($('#meSignedName'), S.profile.name);
}
function open({ why = '', then: next = null } = {}) {
  then = next;
  picked = S.myFace;
  $('#meName').value = S.myName;
  $('#meWhy').hidden = !why;
  setText($('#meWhy'), why);
  draw(); preview();
  if (!dialog.open) dialog.showModal();
  if (!S.profile && !S.myName) $('#meName').focus();
}
on('me:open', o => open(o));
/** Makes sure friends will see a real name before doing something with them. */
export function needName(why, next) { if (S.myName || S.profile) next(); else open({ why, then: next }); }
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
$('#wipeBtn').onclick = async () => {
  if (!(await confirmDialog({ title: 'Delete your data?', text: 'This clears your name, face, library, saved files and recent rooms from this browser, and your synced library if you’re signed in. It can’t be undone.', yes: 'Delete everything', danger: true }))) return;
  await deleteRemoteLibrary();
  wipeLibrary();
  await clearSongs();
  if (S.roomCode) emit('room:leave');
  try { Object.keys(localStorage).filter(k => k.startsWith('jam:')).forEach(k => localStorage.removeItem(k)); } catch { /* private mode */ }
  sessionStorage.clear();
  location.href = '/';
};

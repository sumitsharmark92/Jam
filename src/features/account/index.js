// Making an account, signing in, a forgotten password, and the big steps that ask for your password again.
// One page does it all: a user ID and a password. After signing up it shows the recovery code, once.
// Listens: account:open ({ why, then, cancelled, step }), account:ended, account:security, account:blocked
import './account.css';
import { $, btn, confirmDialog, dialogSetup, el, setIcon, setText } from '../../ui/dom.js';
import { emit, on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { accountsOn, accountsReady, again, api, changePassword, forgetSession, recover, setBlocked, signIn, signOutOthers, signUp, signedIn } from '../../core/account.js';
import { face } from '../../ui/faces.js';
import { toast } from '../../ui/toast.js';

const dialog = dialogSetup($('#accountDialog')), ID = /^[A-Za-z0-9][A-Za-z0-9._]{1,18}[A-Za-z0-9]$/;
const STEPS = {
  up: { title: 'Make your account', go: 'Create account', busy: 'Making it…', other: 'I have an account', to: 'in' },
  in: { title: 'Welcome back', go: 'Sign in', busy: 'Signing in…', other: 'Make a new account', to: 'up' },
  forgot: { title: 'Set a new password', go: 'Save and sign in', busy: 'Checking the code…', other: 'Back to sign in', to: 'in' },
};
let step = 'up', plan = {}, finished = false, busy = false;

function draw(next) {
  step = next;
  const s = STEPS[step], up = step === 'up', forgot = step === 'forgot';
  setText($('#accTitle'), s.title);
  setText($('#accLine'), up ? `${plan.why ? `You need one ${plan.why}. ` : ''}Your rooms, chats and songs stay with you, on any phone.` : forgot ? 'With the recovery code from when you made your account.' : plan.why ? `Sign in ${plan.why}.` : 'Your rooms, chats and songs are where you left them.');
  $('#accForm').hidden = false; $('#accKeep').hidden = true;
  $('#accCodeField').hidden = !forgot;
  $('#accOwnerField').hidden = true;
  $('#accTerms').hidden = !up;
  $('#accForgot').hidden = step !== 'in';
  $('#accPwHelp').hidden = step === 'in';
  $('#accPw').autocomplete = step === 'in' ? 'current-password' : 'new-password';
  setText($('#accPwLabel'), forgot ? 'New password' : 'Password');
  setText($('#accSwitch'), s.other);
  working(false);
  say(''); idHelp();
}
const say = text => setText($('#accError'), text);
function working(yes) { busy = yes; $('#accGo').disabled = yes; setText($('#accGo'), yes ? STEPS[step].busy : STEPS[step].go); }

/** Shows whether a new user ID is free, while it's typed. */
let asked = 0;
function idHelp(text = '', kind = '') {
  const h = $('#accIdHelp');
  h.hidden = step !== 'up';
  setText(h, text || 'Friends see it next to your name. Letters, numbers, dots and underscores.');
  h.className = kind;
}
let typing;
$('#accId').addEventListener('input', () => {
  const v = $('#accId').value.trim(), n = ++asked;
  say('');
  clearTimeout(typing);
  if (step !== 'up') return;
  $('#accOwnerField').hidden = true;
  if (!v) return idHelp();
  if (/[^A-Za-z0-9._]/.test(v)) return idHelp('Only letters, numbers, dots and underscores.', 'bad');
  if (v.length < 3) return idHelp('At least 3 characters.');
  if (!ID.test(v) || /[._]{2}/.test(v)) return idHelp('Start and end with a letter or a number.', 'bad');
  idHelp('Checking…');
  typing = setTimeout(async () => {
    const r = await api('id.free', { username: v });
    if (n !== asked || step !== 'up') return;
    idHelp(!r.ok ? '' : r.free ? `${v} is free` : `${v} is taken. Try another.`, !r.ok ? '' : r.free ? 'good' : 'bad');
  }, 350);
});
$('#accEye').onclick = () => {
  const p = $('#accPw'), show = p.type === 'password';
  p.type = show ? 'text' : 'password';
  setIcon($('#accEye'), show ? 'eyeoff' : 'eye');
  $('#accEye').setAttribute('aria-pressed', String(show));
  $('#accEye').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  p.focus({ preventScroll: true });
};
const hidePw = () => { if ($('#accPw').type === 'text') $('#accEye').click(); };

function open({ why = '', then = null, cancelled = null, step: first = '' } = {}) {
  if (signedIn()) return then?.();
  plan = { why, then, cancelled };
  finished = false;
  $('#accPw').value = ''; $('#accCode').value = ''; $('#accOwner').value = '';
  hidePw();
  draw(first || (localKnown() ? 'in' : 'up'));
  if (!dialog.open) dialog.showModal();
  ($('#accId').value ? $('#accPw') : $('#accId')).focus({ preventScroll: true });
}
/** Someone who signed in on this device before starts at "Welcome back". */
const localKnown = () => { try { return !!localStorage.getItem('jam:known'); } catch { return false; } };
const remember = user => { try { localStorage.setItem('jam:known', user); } catch { /* private mode */ } };
on('account:open', open);
dialog.addEventListener('close', () => { $('#accPw').value = ''; if (finished) return; const { cancelled } = plan; plan = {}; cancelled?.(); });

$('#accSwitch').onclick = () => { draw(STEPS[step].to); $('#accId').focus({ preventScroll: true }); };
$('#accForgot').onclick = () => { draw('forgot'); ($('#accId').value ? $('#accCode') : $('#accId')).focus({ preventScroll: true }); };
$('#accId').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const next = [$('#accCode'), $('#accOwner'), $('#accPw')].find(x => x.offsetParent && !x.value); if (next) next.focus(); else $('#accForm').requestSubmit(); } });

$('#accForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (busy) return;
  const username = $('#accId').value.trim(), password = $('#accPw').value, code = $('#accCode').value.trim(), ownerCode = $('#accOwner').value.trim();
  if (!username) { say('Type your user ID.'); return $('#accId').focus(); }
  if (step === 'up' && (!ID.test(username) || /[._]{2}/.test(username))) { say('A user ID has 3 to 20 letters, numbers, dots or underscores.'); return $('#accId').focus(); }
  if (step === 'forgot' && code.replace(/[^A-Za-z0-9]/g, '').length !== 16) { say('A recovery code has 16 letters and numbers.'); return $('#accCode').focus(); }
  if (!password) { say(step === 'in' ? 'Type your password.' : 'Choose a password.'); return $('#accPw').focus(); }
  if (step !== 'in' && password.length < 8) { say('Use a password with at least 8 characters.'); return $('#accPw').focus(); }
  if (plan.then) emit('room:joining'); // inside the tap: the music may start as soon as we're in
  say(''); working(true);
  const r = step === 'up' ? await signUp({ username, password, ownerCode }) : step === 'in' ? await signIn(username, password) : await recover({ username, code, password });
  working(false);
  if (!r.ok) {
    if (r.reason === 'owner') { $('#accOwnerField').hidden = false; if (!ownerCode) { $('#accOwner').focus(); return say(''); } }
    if (r.reason === 'taken' || r.reason === 'bad_id') $('#accId').focus();
    if (r.made) { draw('in'); return say('Your account is ready. Sign in with it now.'); }
    return say(r.error);
  }
  finished = true;
  remember(username);
  hidePw();
  if (r.recovery) return keepCode(r.recovery, { first: step === 'up' });
  dialog.close();
  if (!plan.then) toast(`Hi ${S.myName}`);
  go();
});
function go() { const { then } = plan; plan = {}; then?.(); }

// ---------- the recovery code ----------
/** Two lines of two groups, so it never breaks in the middle of one. */
export const codeParts = c => c.split('-').map((p, i, all) => el('span', null, i < all.length - 1 ? `${p}-` : p));
let code = '', onKept = null;
function keepCode(c, { first = false, done = null } = {}) {
  code = c; onKept = done;
  $('#accForm').hidden = true; $('#accKeep').hidden = false;
  setText($('#accTitle'), first ? `You’re in, ${S.myName}` : 'Your new recovery code');
  setText($('#accLine'), 'Keep this code somewhere safe. If you forget your password, it’s the way back in. It’s shown only once.');
  $('#accRecovery').replaceChildren(...codeParts(c));
  setText($('#accDone'), plan.then ? (/join/.test(plan.why) ? 'Join and listen' : 'Continue') : 'I’ve kept it');
  if (!dialog.open) dialog.showModal();
  $('#accTitle').focus({ preventScroll: true });
}
$('#accCopy').onclick = async () => { try { await navigator.clipboard.writeText(code); toast('Copied'); } catch { toast('Couldn’t copy. Write it down instead.'); } };
$('#accSave').onclick = () => {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([`Humtaal recovery code\n\nUser ID: ${S.account?.user || ''}\nCode: ${code}\n\nForgot your password? Open ${location.host}, tap Sign in, then "Forgot your password?".\nAnyone with this code can get into your account, so keep it to yourself.\n`], { type: 'text/plain' }));
  a.download = 'humtaal-recovery-code.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('#accDone').onclick = () => { code = ''; $('#accRecovery').textContent = ''; finished = true; dialog.close(); const done = onKept; onKept = null; done?.(); go(); };

// ---------- "type your password again" ----------
const ask = dialogSetup($('#againDialog'));
let answer = null;
/** Checks the password, then runs `next`. Used before anything that can't be undone. */
export function withPassword({ title = 'Your password', text = '', yes = 'Continue', danger = false }) {
  setText($('#againTitle'), title); setText($('#againText'), text); setText($('#againGo'), yes); setText($('#againError'), '');
  $('#againGo').className = `btn ${danger ? 'danger' : 'primary'}`;
  $('#againUser').value = S.account.user; $('#againPw').value = '';
  ask.showModal();
  $('#againPw').focus();
  return new Promise(done => { answer = done; });
}
$('#againForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!$('#againPw').value) return $('#againPw').focus();
  $('#againGo').disabled = true;
  const r = await again($('#againPw').value);
  $('#againGo').disabled = false;
  if (!r.ok) { setText($('#againError'), r.reason === 'wrong' ? 'That isn’t your password.' : r.error); return $('#againPw').select(); }
  const done = answer;
  answer = null;
  ask.close();
  done?.(true);
});
ask.addEventListener('close', () => { $('#againPw').value = ''; const done = answer; answer = null; done?.(false); });

// ---------- password and sign-in ----------
const security = dialogSetup($('#securityDialog'));
const codeLine = () => setText($('#secCodeLine'), S.account?.code ? `The way back in if you forget your password. Yours is from ${new Date(S.account.code).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}.` : 'You don’t have one yet. It’s the way back in if you forget your password.');
on('account:security', () => { $('#secForm').reset(); $('#secUser').value = S.account.user; setText($('#secError'), ''); codeLine(); security.showModal(); });
security.addEventListener('close', () => $('#secForm').reset());
$('#secForm').addEventListener('submit', async e => {
  e.preventDefault();
  const old = $('#secOld').value, next = $('#secNew').value, say_ = t => setText($('#secError'), t);
  if (!old) return $('#secOld').focus();
  if (next.length < 8) { say_('Use a password with at least 8 characters.'); return $('#secNew').focus(); }
  if (next.toLowerCase().startsWith(S.account.user.toLowerCase()) && next.length < S.account.user.length + 5) { say_('Don’t use your user ID as your password.'); return $('#secNew').focus(); }
  $('#secGo').disabled = true;
  const r = await changePassword(old, next);
  $('#secGo').disabled = false;
  if (!r.ok) return say_(r.error);
  security.close();
  toast('Password changed. Other phones and computers were signed out.', { ms: 5000 });
});
$('#secCode').onclick = async () => {
  if (!(await withPassword({ title: 'Make a new recovery code', text: 'The old one stops working.', yes: 'Make a new code' }))) return;
  const r = await api('code.new');
  if (!r.ok) return toast(r.error);
  S.account.code = Date.now();
  security.close();
  plan = {};
  keepCode(r.recovery);
};
$('#secOthers').onclick = async () => { const r = await signOutOthers(); toast(r.ok ? 'Signed out everywhere else' : 'Couldn’t do that now. Try again in a minute.'); };

// ---------- people you've blocked ----------
const blocked = dialogSetup($('#blockedDialog'));
function drawBlocked() {
  const list = S.account?.blocked || [];
  $('#blockedList').replaceChildren(...list.map(u => el('li', 'person', face(u, 40), el('span', 'grow', el('b', 'cut', u.name), el('span', 'cut', u.user)), btn('btn small', 'Unblock', () => block(u, false)))));
  if (!list.length) $('#blockedList').append(el('li', 'empty', 'Nobody.'));
}
on('account:blocked', () => { drawBlocked(); blocked.showModal(); });
on('blocked:change', drawBlocked);
/** Blocks someone, or lets them back. */
export async function block(u, yes = true) {
  const r = await api(yes ? 'block' : 'unblock', { user: u.user });
  if (!r.ok) { toast(r.error); return false; }
  setBlocked(r.blocked);
  toast(yes ? `${u.name} is blocked` : `${u.name} isn’t blocked any more`);
  return true;
}

// ---------- leaving for good ----------
/** Deletes the account and everything kept with it, after the password. */
export async function deleteAccount() {
  if (!(await confirmDialog({ title: 'Delete your account?', text: 'Your messages, history, library and user ID are deleted for good, for everyone. This can’t be undone. You can download your data first.', yes: 'Delete my account', danger: true }))) return false;
  if (!(await withPassword({ title: 'Delete your account', text: `This deletes ${S.account.user} and everything in it.`, yes: 'Delete for good', danger: true }))) return false;
  const r = await api('delete');
  if (!r.ok) { toast(r.error, { ms: 6000 }); return false; }
  try { localStorage.removeItem('jam:known'); } catch { /* private mode */ }
  forgetSession();
  return true;
}

// Links from outside: /?account=in, up or forgot.
on('app:ready', () => {
  const to = new URLSearchParams(location.search).get('account');
  if (!STEPS[to]) return;
  history.replaceState(history.state, '', '/');
  accountsReady.then(() => { if (accountsOn() && !signedIn()) open({ step: to }); });
});
on('account:ended', ({ why }) => {
  if (why === 'suspended') toast('This account is suspended. Ask the person who runs Humtaal.', { ms: 9000 });
  else if (why === 'expired') toast('You’ve been signed out. Sign in again to carry on.', { ms: 8000, action: { label: 'Sign in', run: () => open({ step: 'in' }) } });
});

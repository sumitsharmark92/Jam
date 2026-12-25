// Admin: reports to look at, the people who use Humtaal, their rooms, and how much is going on.
// Only the admin's own account sees this, and the database checks that on every request: this page is just a window.
// The admin sees reported messages with the few before them, not everyone's chats.
// Listens: admin:open, view:change, account:change
import './admin.css';
import { $, btn, dialogSetup, el, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { api, loadMe } from '../../core/account.js';
import { ask, canSleep, liveUrl } from '../../core/socket.js';
import { currentView, go } from '../../core/views.js';
import { face } from '../../ui/faces.js';
import { toast } from '../../ui/toast.js';
import { skeletonRows } from '../songs/index.js';
import { codeParts, withPassword } from '../account/index.js';

const TABS = [['reports', 'Reports'], ['people', 'People'], ['rooms', 'Rooms'], ['numbers', 'Numbers']];
const REASONS = { rude: 'Bullying or insults', spam: 'Spam or a scam', hate: 'Hate', sexual: 'Sexual content', child: 'A child is in danger', violence: 'Threats or violence', other: 'Something else' };
let tab = 'reports', turn = 0, q = '', doneToo = false;

const when = t => (t ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', ...(new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) : '');
const num = n => Number(n || 0).toLocaleString();
const many = (n, one, more) => (n === 1 ? `1 ${one}` : `${num(n)} ${more}`);
const empty = (title, text) => el('div', 'empty', el('b', null, title), text && el('p', null, text));
const trouble = r => el('div', 'empty', el('b', null, 'Couldn’t load that'), el('p', null, r.error), btn('btn small', 'Try again', draw));
const older = fill => { const b = btn('btn wide', 'Show older', async () => { b.disabled = true; await fill(b); }); return b; };
/** Asks for the password first when the database wants a fresh sign-in, then tries again. */
async function sure(action, args, why) {
  let r = await api(action, args);
  if (r.reason === 'password' && await withPassword(why)) r = await api(action, args);
  if (!r.ok && r.reason !== 'password') toast(r.error);
  return r;
}

// ---------- drawing ----------
function draw() {
  if (currentView() !== 'admin') return;
  const n = ++turn;
  $('#adminTabs').replaceChildren(...TABS.map(([id, label]) => { const b = btn('', id === 'reports' && S.account?.reports ? `${label} ${S.account.reports}` : label, () => { tab = id; q = ''; draw(); }); b.setAttribute('aria-pressed', String(tab === id)); return b; }));
  $('#adminBody').replaceChildren(skeletonRows(4));
  ({ reports, people, rooms, numbers })[tab](n);
}
/** A list that asks for older entries from the bottom. */
async function pages(n, action, args, key, line, stamp, none, head = null) {
  const ul = el('ul', 'admin-list');
  let last;
  const next = async button => {
    const r = await api(action, { ...args, ...(last ? { before: last } : {}) });
    if (n !== turn) return;
    if (!r.ok) return last ? toast(r.error) : $('#adminBody').replaceChildren(...[head, trouble(r)].filter(Boolean));
    button?.remove();
    if (!last) $('#adminBody').replaceChildren(...[head, r[key].length ? ul : none].filter(Boolean));
    ul.append(...r[key].map(line));
    last = r[key].at(-1)?.[stamp];
    if (r.more) $('#adminBody').append(older(next));
  };
  await next();
}

function reports(n) {
  const seg = el('div', 'chips', ...[[false, 'Open'], [true, 'Closed']].map(([v, label]) => { const b = btn('chip', label, () => { doneToo = v; draw(); }); b.setAttribute('aria-pressed', String(doneToo === v)); return b; }));
  return pages(n, 'admin.reports', { done: doneToo }, 'reports', reportCard, 'at', empty(doneToo ? 'Nothing closed yet' : 'No open reports', doneToo ? '' : 'When someone reports a message, a person or a room, it shows up here.'), seg);
}
const quote = t => { const b = el('blockquote', 'report-quote', t); b.tabIndex = 0; return b; };
function reportCard(r) {
  const li = el('li', 'report');
  const close = async outcome => { const x = await sure('admin.report.done', { id: r.id, outcome }, {}); if (!x.ok) return; li.remove(); await loadMe(); draw(); };
  const line = m => el('p', null, el('b', null, `${m.user}: `), m.text);
  const acts = r.done ? [el('p', 'muted', `Closed ${when(r.done)}${r.outcome ? `: ${r.outcome}` : ''}`)] : [el('div', 'lib-acts',
    r.kept && btn('btn small', 'Delete the message', async () => { const x = await sure('admin.message.delete', { id: r.messageId, why: r.reason }, {}); if (x.ok) { toast('Deleted for everyone'); close('Deleted the message'); } }, { icon: 'trash', small: true }),
    r.about && !r.gone && !r.suspended && btn('btn danger small', `Suspend ${r.about}`, () => suspend(r.about, REASONS[r.reason], () => close(`Suspended ${r.about}`)), { icon: 'block', small: true }),
    r.about && !r.gone && btn('btn small', 'About them', () => person(r.about)),
    r.code && r.kind !== 'contact' && btn('btn small', 'Close the room', () => closeRoom(r.code, r.room, REASONS[r.reason], () => close('Closed the room')), { icon: 'x', small: true }),
    btn('btn small', 'Close, nothing to do', () => close('Nothing to do')))];
  if (r.kind === 'contact') {
    li.append(el('div', 'report-top', el('b', null, 'A message to you')), el('p', 'muted', `${when(r.at)}, from ${r.by || 'someone who isn’t signed in'}${r.note ? `. Answer at: ${r.note}` : ''}`), quote(r.message), r.done ? acts[0] : el('div', 'lib-acts', btn('btn small', 'Done', () => close('Read'))));
    return li;
  }
  li.append(
    el('div', 'report-top', el('b', null, r.kind === 'message' ? `A message by ${r.about || 'someone'}` : r.kind === 'person' ? r.about || 'Someone' : `The room “${r.room}”`), el('span', `tag ${['child', 'violence'].includes(r.reason) ? 'live' : ''}`, REASONS[r.reason] || r.reason)),
    el('p', 'muted', `${when(r.at)}, sent by ${r.by || 'someone who left'}, in “${r.room || 'a room'}”${r.gone && r.about ? '. That account is deleted.' : r.suspended ? '. Suspended already.' : ''}`),
    r.message ? quote(r.message) : null, r.note ? el('p', null, `“${r.note}”`) : null,
    r.context?.length ? el('details', 'data', el('summary', null, r.kind === 'message' ? 'What came before it' : 'Their last messages there'), el('div', 'report-context', ...r.context.map(line))) : null, ...acts);
  for (const x of [...li.children]) if (!x) x.remove();
  return li;
}

function people(n) {
  const input = el('input');
  input.type = 'search'; input.placeholder = 'Find someone'; input.value = q; input.maxLength = 30; input.setAttribute('aria-label', 'Find someone by user ID or name');
  let typing;
  input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { q = input.value.trim(); const m = ++turn; list(m); }, 350); });
  const list = m => pages(m, 'admin.people', { q }, 'people', p => el('li', 'person row-item', face({ ...p, pid: p.user }, 40), el('span', 'grow', el('b', 'cut', p.name, el('span', 'uid', p.user)),
    el('span', 'cut', `${p.suspended ? 'Suspended. ' : ''}Last here ${when(p.seen)}${p.reports ? `, ${many(p.reports, 'report', 'reports')}` : ''}`)), p.admin ? el('span', 'role', 'Admin') : null, btn('hit', '', () => person(p.user), { aria: `About ${p.user}` })), 'since', empty(q ? 'Nobody by that name' : 'Nobody yet'), input).then(() => { if (q) input.focus(); });
  return list(n);
}
/** Somebody was in it a moment ago: the live server notes that every minute. */
const isLive = r => !r.ended && Date.now() - r.last < 3 * 60000;
const rooms = n => pages(n, 'admin.rooms', {}, 'rooms', r => el('li', 'row-item', el('span', 'grow', el('b', 'cut', r.name, el('span', 'uid', r.code)),
  el('span', null, `${when(r.last)}. ${r.owner ? `Started by ${r.owner}. ` : ''}${many(r.people, 'person', 'people')}, ${many(r.songs, 'song', 'songs')}, ${many(r.messages, 'message', 'messages')}.${r.public ? ' Open to everyone.' : ''}${r.ended ? ' Ended.' : ''}`)),
  ...(isLive(r) ? [btn('btn small', 'Close', () => closeRoom(r.code, r.name, '', draw), { aria: `Close the room ${r.name}, ${r.code}` })] : [])), 'last', empty('No rooms yet'));

// ---------- numbers ----------
async function numbers(n) {
  const server = el('section', 'health', el('h2', null, 'The live server'), el('p', 'muted', 'Asking how it is…'));
  health().then(words => server.replaceChildren(server.firstChild, ...words));
  const r = await api('admin.stats', { tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
  if (n !== turn) return;
  if (!r.ok) return $('#adminBody').replaceChildren(trouble(r), server);
  const s = r.stats, mb = s.bytes / 1048576, tile = (value, label, more) => el('div', 'stat', el('b', 'num', value), el('span', null, label), more ? el('small', 'muted', more) : null);
  $('#adminBody').replaceChildren(
    el('div', 'stats', tile(num(s.people), 'accounts', `${num(s.newToday)} new today`), tile(num(s.activeWeek), 'people this week', `${num(s.activeToday)} today`), tile(num(s.songs), 'songs played', `${num(s.songsToday)} today`), tile(num(s.messages), 'messages', `${num(s.messagesToday)} today`), tile(num(s.rooms), 'rooms', `${num(s.roomsToday)} used today`), tile(`${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`, 'of storage used', 'The free plan has 500 MB')),
    server, chart(s.days));
}
/** How the live server is, in words. It tells anyone who asks (/readyz), so there's nothing secret in it. */
async function health() {
  const answer = url => fetch(url, { cache: 'no-store' }).then(r => r.json()).catch(() => null);
  const [r, site] = await Promise.all([answer(`${liveUrl}/readyz`), answer('/api/config')]), wrong = [];
  if (!r?.saving) return [el('p', 'bad', 'It doesn’t answer.'), el('p', 'muted', canSleep ? 'On the free plan it sleeps when nobody is listening, and needs about a minute to wake up. Look again then.' : 'Is it running?')];
  if (!r.ok) wrong.push('Its storage for rooms doesn’t answer. Rooms carry on, but a restart would end them now.');
  if (!r.saving.on) wrong.push('It doesn’t save any history: SUPABASE_RECORD_KEY isn’t set there.');
  else if (!r.saving.ok) wrong.push(`It can’t save history right now: ${many(r.saving.waiting, 'thing is', 'things are')} waiting. It keeps them, and goes on trying.`);
  if (site && site.version !== r.version) wrong.push(`It runs version ${r.version}, and the website ${site.version}. Both should be the same.`);
  return [...(wrong.length ? wrong.map(w => el('p', 'bad', w)) : [el('p', 'good', 'Everything works.')]),
    el('p', 'muted', `Version ${r.version}, running since ${when(Date.now() - r.up * 1000)}, with ${r.memory} MB of memory.${r.storage === 'memory' ? ' Rooms are only in its memory, so a restart ends them: REDIS_URL isn’t set there.' : ''}`)];
}
/** People in rooms on each of the last 14 days: thin columns, the exact numbers on touch, focus and in a table. */
function chart(days) {
  const top = Math.max(1, ...days.map(d => d.people)), name = d => new Date(`${d.day}T12:00`).toLocaleDateString([], { day: 'numeric', month: 'short' });
  const tip = el('p', 'chart-tip num');
  const tell = d => tip.replaceChildren(el('b', null, many(d.people, 'person', 'people')), ` on ${name(d)}, ${many(d.songs, 'song', 'songs')}, ${many(d.messages, 'message', 'messages')}`);
  const cols = el('div', 'cols', ...days.map(d => {
    const b = btn('col', '', () => tell(d), { aria: `${name(d)}: ${many(d.people, 'person', 'people')}` }), bar = el('i');
    bar.style.height = `${d.people ? Math.max(3, (d.people / top) * 100) : 0}%`;
    b.append(bar);
    b.addEventListener('pointerenter', () => tell(d));
    b.addEventListener('focus', () => tell(d));
    return b;
  }));
  tell(days.at(-1));
  const table = el('table', null, el('caption', 'sr', 'The last 14 days'), el('thead', null, el('tr', null, ...['Day', 'People', 'Songs', 'Messages'].map(h => { const th = el('th', null, h); th.scope = 'col'; return th; }))), el('tbody', null, ...[...days].reverse().map(d => el('tr', null, el('td', null, name(d)), ...[d.people, d.songs, d.messages].map(v => el('td', 'num', num(v)))))));
  return el('section', 'chart', el('h2', null, 'People in rooms, last 14 days'), tip, cols, el('div', 'cols-axis muted', el('span', null, name(days[0])), el('span', null, 'Today')), el('details', 'data', el('summary', null, 'As a table'), table));
}

// ---------- one person ----------
const dialog = dialogSetup($('#adminDialog'));
async function person(user) {
  setText($('#adminDialogTitle'), user);
  $('#adminDialogBody').replaceChildren(skeletonRows(2));
  if (!dialog.open) dialog.showModal();
  const r = await api('admin.person', { user });
  if (!r.ok) return $('#adminDialogBody').replaceChildren(empty('Couldn’t load that', r.error));
  const p = r.person;
  $('#adminDialogBody').replaceChildren(...[
    el('div', 'person', face({ ...p, pid: p.user }, 40), el('span', 'grow', el('b', null, p.name), el('span', null, `Joined ${when(p.since)}, last here ${when(p.seen)}`))),
    p.suspended ? el('p', 'error', `Suspended ${when(p.suspended)}${p.why ? `: ${p.why}` : ''}`) : null,
    el('p', null, `${many(p.messages, 'message', 'messages')}, ${many(p.songs, 'song added', 'songs added')}. Reported ${p.reports === 1 ? 'once' : `${num(p.reports)} times`}, blocked by ${many(p.blockedBy, 'person', 'people')}.`),
    p.rooms.length ? el('div', 'field', el('span', null, 'Rooms lately'), el('ul', 'admin-list', ...p.rooms.map(x => el('li', null, `${x.name} (${x.code}), ${when(x.last)}`)))) : null,
    p.admin ? null : el('div', 'lib-acts',
      p.suspended ? btn('btn', 'Let them back in', async () => { const x = await sure('admin.unsuspend', { user }, { title: 'Let them back in', text: `${user} can sign in again.`, yes: 'Let them back in' }); if (x.ok) { toast(`${user} can sign in again`); person(user); draw(); } })
        : btn('btn danger', 'Suspend', () => suspend(user, '', () => { person(user); draw(); }), { icon: 'block' }),
      btn('btn', 'New recovery code', async () => {
        const x = await sure('admin.code', { user }, { title: 'New recovery code', text: `For ${user}, who forgot their password. The old code stops working. Only give it to them if you’re sure it’s them.`, yes: 'Make the code' });
        if (x.ok) $('#adminDialogBody').append(el('div', 'field', el('span', null, 'Give them this code. It’s shown only now.'), el('output', 'acc-code poster num', ...codeParts(x.recovery)), el('p', 'muted', 'They tap Sign in, then “Forgot your password?”.')));
      }, { icon: 'key' })),
  ].filter(Boolean));
}
function suspend(user, why, done) {
  setText($('#adminDialogTitle'), `Suspend ${user}?`);
  const input = el('input');
  input.value = why; input.maxLength = 200; input.placeholder = 'They see this when they try to sign in';
  const go_ = btn('btn danger', 'Suspend', async () => {
    go_.disabled = true;
    const x = await sure('admin.suspend', { user, why: input.value.trim() }, { title: `Suspend ${user}`, text: 'Type your password to confirm.', yes: 'Suspend', danger: true });
    go_.disabled = false;
    if (!x.ok) return;
    dialog.close();
    toast(`${user} is suspended`);
    done();
  });
  $('#adminDialogBody').replaceChildren(el('p', 'muted', 'They’re signed out everywhere and taken out of their room within a minute. You can let them back in later.'), el('label', 'field', el('span', null, 'Why?'), input), el('div', 'row', btn('btn quiet', 'Cancel', () => dialog.close()), el('span', 'grow'), go_));
  if (!dialog.open) dialog.showModal();
}

function closeRoom(code, name, why, done) {
  setText($('#adminDialogTitle'), `Close “${name || code}”?`);
  const yes = btn('btn danger', 'Close the room', async () => {
    yes.disabled = true;
    const r = await ask('admin:close', { code });
    yes.disabled = false;
    if (!r.ok && r.reason !== 'gone') return toast(r.error);
    await api('admin.room.closed', { code, why });
    dialog.close();
    toast(r.ok ? 'The room is closed' : r.error);
    done();
  });
  $('#adminDialogBody').replaceChildren(el('p', 'muted', 'Everyone in it is sent out and the music stops. They can start a new room; to keep someone out, suspend them.'), el('div', 'row', btn('btn quiet', 'Cancel', () => dialog.close()), el('span', 'grow'), yes));
  if (!dialog.open) dialog.showModal();
}

$('#adminBack').onclick = () => history.back();
on('admin:open', () => { if (S.account?.admin) go('admin', { focus: true }); });
on('view:change', v => { if (v === 'admin') { if (S.account?.admin) draw(); else go('home', { replace: true }); } else turn++; });
on('account:change', () => { if (currentView() === 'admin' && !S.account?.admin) go('home', { replace: true }); });

// "Everything that's saved": what this browser and the live server keep about you, read from where it really lies, down to the
// last little note. Each thing can be opened and deleted. Listens: data:open
import './mydata.css';
import { $, btn, confirmDialog, dialogSetup, el, icon, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { ask, live } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { clientId, recentRooms } from '../../utils/storage.js';
import { faceName, FACES } from '../../ui/faces.js';
import { clearSongs, savedSongs } from '../library/files-db.js';
import { GROUPS, KEYS } from './keys.js';

const dialog = dialogSetup($('#dataDialog')), enc = new TextEncoder();
let touched = false, everything = {}, turn = 0;
const size = n => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 100) / 10} KB` : `${Math.round(n / 1e5) / 10} MB`);
const when = t => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const parse = raw => { try { return JSON.parse(raw); } catch { return raw; } };

// ---------- saying it in words ----------
const songLine = t => (Array.isArray(t) ? [t[0], t[1]] : [t.title, t.author]).filter(Boolean).join(', ') + (t.at ? `. ${when(t.at)}` : '');
/** The whole content, line by line, the way a person would write it down. Whatever has no words of its own is shown as it is. */
function inFull(key, v) {
  if (key === 'jam:library') {
    const part = (name, list) => (list?.length ? [`${name} (${list.length})`, ...list.map(t => `   ${songLine(t)}`), ''] : []);
    return [...part('Liked songs', v.liked), ...(v.playlists || []).flatMap(p => part(`Playlist “${p.name}”`, p.items)), ...part('Heard lately', v.history)].join('\n') || 'Empty';
  }
  if (key === 'jam:recent') return v.map(r => `${r.name}, room ${r.code}. ${when(r.at)}`).join('\n');
  if (key === 'jam:friends') return v.map(f => `${f.name}${f.at ? `, since ${when(f.at)}` : ''}`).join('\n');
  if (key === 'jam:shelves') return Object.entries(v).flatMap(([k, l]) => [k, ...l.map(t => `   ${songLine(t)}`)]).join('\n');
  if (Array.isArray(v) && v.every(x => typeof x === 'string')) return v.join('\n');
  return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
}
/** One thing: its name, what it says, how large it is; opened, also why it's kept, all of it, and the way to delete it. */
function entry({ name, says = '', why = '', full = '', bytes = null, secret = false, remove = null }) {
  const d = el('details', 'data-row'), body = el('div', 'data-body', why && el('p', 'muted', why));
  d.append(el('summary', null, el('span', 'grow', el('b', null, name), says && el('span', 'cut', says)), bytes != null && el('span', 'num muted', size(bytes)), icon('down', 's')), body);
  if (full && !secret) body.append(el('pre', null, full));
  if (full && secret) { const b = btn('btn small', 'Show it anyway', () => b.replaceWith(el('pre', null, full))); body.append(b); }
  if (remove) body.append(btn('btn small', 'Delete this', async () => { await remove(); d.remove(); toast(`${name}: deleted`); }));
  return d;
}
const group = (name, ...rows) => el('section', null, el('h3', null, name), ...rows);

// ---------- this browser ----------
function fromStorage(box, where, kept) {
  const out = [];
  for (const k of Object.keys(box).sort()) {
    const raw = box.getItem(k), v = parse(raw), [g = where, name = k, why = 'OneMeet has no description for this yet. This is all of it.', say = null, secret = ''] = KEYS[k] || [], says = k === 'jam:face' && FACES.includes(raw) ? faceName(raw) : say ? say(v ?? raw) : typeof v === 'object' ? '' : String(v);
    kept[k] = secret ? '(not in this file: it works like a key)' : v;
    out.push([where === GROUPS[5] ? where : g, entry({ name, says, why, full: inFull(k, v ?? raw), bytes: enc.encode(k + raw).length, secret: !!secret, remove: () => { touched = true; box.removeItem(k); } })]);
  }
  return out;
}
const answer = async (p, or = null) => { try { return await p; } catch { return or; } };
async function files() {
  const songs = await answer(savedSongs(), []), caches_ = await answer(window.caches?.keys(), []) || [], rows = [];
  everything.songs = songs.map(({ blob, ...t }) => ({ ...t, bytes: blob?.size }));
  rows.push(entry({ name: 'Songs from this device', says: songs.length ? `${songs.length} ${songs.length === 1 ? 'song' : 'songs'}` : 'None', why: 'Files you’ve added yourself. They stay here; friends get them straight from you while you’re in a room.', bytes: songs.reduce((n, s) => n + (s.blob?.size || 0), 0),
    full: songs.map(s => `${s.title}${s.author ? `, ${s.author}` : ''}. ${size(s.blob?.size || 0)}. ${when(s.at)}`).join('\n'), remove: songs.length ? async () => { touched = true; await clearSongs(); } : null }));
  const parts = (await Promise.all(caches_.map(async c => (await (await caches.open(c)).keys()).map(r => new URL(r.url).pathname)))).flat(), space = await answer(navigator.storage?.estimate?.());
  everything.app = parts;
  rows.push(entry({ name: 'The app itself', says: `${parts.length} files`, why: 'Pages, letters and pictures of OneMeet, so that it opens without internet. The same for everybody, nothing about you.', full: parts.join('\n') }));
  if (space?.usage) rows.push(entry({ name: 'Space on this device', says: `${size(space.usage)} used, everything together`, why: 'Measured by your browser.' }));
  return rows;
}
async function permissions() {
  const ask_ = async (name, label, why) => { const p = await answer(navigator.permissions?.query({ name })); return p && entry({ name: label, says: { granted: 'Allowed', denied: 'Not allowed', prompt: 'Not asked yet' }[p.state], why: `${why} You can change it in your browser’s settings for this site.` }); };
  const sub = await answer(navigator.serviceWorker?.getRegistration().then(r => r?.pushManager?.getSubscription()));
  everything.notifications = sub ? new URL(sub.endpoint).hostname : null;
  return (await Promise.all([ask_('microphone', 'Microphone', 'For talking in a room and loud mode.'), ask_('notifications', 'Notifications', 'For calls from friends and mentions.')])).concat(
    entry({ name: 'Address for notifications', says: sub ? new URL(sub.endpoint).hostname : 'None', why: 'Your browser made it when you turned calls on.', full: sub ? sub.endpoint : '', secret: true, remove: sub ? async () => { touched = true; await sub.unsubscribe(); } : null }),
    entry({ name: 'Cookies', says: document.cookie ? 'Some' : 'None', why: 'OneMeet doesn’t set any.', full: document.cookie })).filter(Boolean);
}

// ---------- the live server ----------
const mine = () => ({ clientId, rooms: recentRooms().map(r => r.code) });
async function server(box) {
  const mark = turn;
  if (await live() !== true) return box.replaceChildren(el('p', 'muted', 'The live server doesn’t answer right now, so what it keeps can’t be shown.'));
  const r = await ask('me:data', mine());
  if (mark !== turn) return;
  if (!r?.ok) return box.replaceChildren(el('p', 'muted', r?.error || 'The live server didn’t answer.'));
  const { rooms, met, push } = r;
  everything.liveServer = { rooms, met, push };
  const roles = { owner: 'you started it', host: 'you’re its host', cohost: 'you’re a co-host', member: 'you’ve been in it' };
  box.replaceChildren(
    ...rooms.map(x => entry({ name: `Room “${x.name}”`, says: `${roles[x.role]}, ${x.messages.length} ${x.messages.length === 1 ? 'message' : 'messages'}`, why: `Deleted when the room ends, or 30 days after the last visit. Last used ${when(x.last)}.`,
      full: [`Code: ${x.code}`, x.coming && 'You said you’re coming to the party', x.likes && `${x.likes} of your liked songs, for group picks`, x.pictured && 'Your name and figure, for the picture everybody gets when the room ends', x.songs.length && `Songs you added: ${x.songs.join('; ')}`, x.messages.length && `Your messages:\n${x.messages.map(m => `   ${when(m.at)}  ${m.text}`).join('\n')}`].filter(Boolean).join('\n') })),
    entry({ name: 'People who were in your rooms', says: met.length ? `${met.length}` : 'None', why: 'So that you can call them back. Deleted after 90 days.', full: met.map(m => `${m.name}. ${when(m.at)}`).join('\n') }),
    entry({ name: 'Where notifications go', says: push.length ? push.join(', ') : 'Nowhere', why: 'Only if you’ve turned on “Call me when they jam again”.' }),
    entry({ name: 'Your internet address', says: 'In memory only', why: 'Every server sees it. It’s used against abuse, and never written down.' }));
}

// ---------- all of it ----------
async function draw() {
  const mark = ++turn;
  everything = { made: new Date().toISOString(), thisBrowser: {}, thisTab: {} };
  const rows = [...fromStorage(localStorage, 'Small reminders', everything.thisBrowser), ...fromStorage(sessionStorage, GROUPS[5], everything.thisTab)], far = el('div', null, el('p', 'muted', 'Asking the live server…'));
  const [f, p] = await Promise.all([files(), permissions()]);
  if (mark !== turn) return;
  $('#dataList').replaceChildren(...GROUPS.map(g => [g, rows.filter(r => r[0] === g).map(r => r[1])]).filter(([, l]) => l.length).map(([g, l]) => group(g, ...l)), group('Files on this device', ...f), group('What you’ve allowed', ...p), group('On our live server', far),
    group('What we can’t show', entry({ name: 'Reports and letters to us', why: 'If you’ve sent any, they’re kept for up to a year. They aren’t linked to this device, so this page can’t find them. Write to us on the contact page to have one deleted.' }),
      entry({ name: 'What YouTube, Spotify and Instagram keep', why: 'Their players set their own cookies when they’re used. Only they and your browser’s settings can show and delete those.' })));
  setText($('#dataSum'), `${rows.length} things in this browser, ${size(enc.encode(Object.entries({ ...localStorage }).flat().join('')).length)} together. No account, no email, no phone number. Tap a line to see all of it.`);
  server(far);
}
on('data:open', () => { touched = false; $('#dataList').replaceChildren(); setText($('#dataSum'), 'Looking…'); dialog.showModal(); draw(); });
dialog.addEventListener('close', () => { turn++; if (touched) location.reload(); }); // so that nothing deleted lives on in this page

$('#dataSave').onclick = () => {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(everything, null, 2)], { type: 'application/json' }));
  a.download = 'my-onemeet-data.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
/** Everything, here and on the live server. True when it's gone. */
export async function deleteEverything() {
  if (!(await confirmDialog({ title: 'Delete everything?', text: 'Your name, library, songs and settings on this device, and your messages and name on our live server. Rooms you started end, if nobody else is in them. It can’t be undone.', yes: 'Delete everything', danger: true }))) return false;
  const far = await live() === true && await ask('me:forget', mine());
  if (!far?.ok && !(await confirmDialog({ title: 'The live server doesn’t answer', text: 'So your messages and your name there can’t be deleted right now. They go by themselves 30 days after the last visit to a room. Delete what’s on this device anyway?', yes: 'Delete it here', danger: true }))) return false;
  await answer(navigator.serviceWorker?.getRegistration().then(r => r?.pushManager?.getSubscription()).then(s => s?.unsubscribe()));
  await clearSongs();
  try { localStorage.clear(); sessionStorage.clear(); } catch { /* private mode */ }
  await answer(navigator.serviceWorker?.getRegistration().then(r => r?.unregister())); // from now on they're new here, and get the homepage
  return true;
}
$('#dataWipe').onclick = async () => { if (await deleteEverything()) location.href = '/'; };

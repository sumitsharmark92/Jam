// Calls: whoever started a room can call back the people who were in their rooms before, with a real notification. You get such
// calls only if you want them. OneMeet asks once, after you've been in somebody's room for a while, and there's a switch in Settings.
// Listens: room:entered, room:left, call:open (from the room's menu), settings:open
import './call.css';
import { $, btn, dialogSetup, el } from '../../ui/dom.js';
import { emit, on } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { ask, socket } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { face } from '../../ui/faces.js';
import { clientId, store } from '../../utils/storage.js';
import { isIOS, isInstalled } from '../../utils/links.js';

let key = '';
const able = () => !!key && !S.offline && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const wanted = () => store.get('jam:calls') === '1' && window.Notification?.permission === 'granted';
const ago = at => { const d = Math.floor((Date.now() - at) / 86400000); return d < 1 ? 'today' : d < 2 ? 'yesterday' : `${d} days ago`; };
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

// ---------- being called ----------
/** Gives the live server this browser's address. Returns false if the browser won't have it. */
async function tell() {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && store.get('jam:pushkey') !== key) { await sub.unsubscribe().catch(() => {}); sub = null; } // made for other keys
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  store.set('jam:pushkey', key);
  return (await ask('call:me', { sub: sub.toJSON(), clientId }))?.ok;
}
async function turnOn() {
  if (!able()) { toast(isIOS && !isInstalled() ? 'An iPhone only rings for a Home Screen icon: in Safari tap Share, “Add to Home Screen”, and turn this on there. For the music, stay in Safari.' : 'This browser can’t receive calls.', { ms: 9000 }); return false; }
  if (await Notification.requestPermission() !== 'granted') { toast('Notifications are blocked. Allow them in your browser’s site settings.', { ms: 6000 }); return false; }
  const ok = await tell().catch(() => false);
  if (ok) store.set('jam:calls', '1');
  toast(ok ? 'You’ll get a notification when they jam again' : 'That didn’t work. Try again in a minute.');
  return !!ok;
}
async function turnOff() {
  store.set('jam:calls', '0');
  const sub = await navigator.serviceWorker?.ready.then(r => r.pushManager?.getSubscription()).catch(() => null);
  if (sub) { ask('call:me', { on: false, endpoint: sub.endpoint, clientId }); sub.unsubscribe().catch(() => {}); }
}
$('#prefCalls').onchange = async e => { const t = e.target; if (t.checked) t.checked = await turnOn(); else turnOff(); };
on('settings:open', () => { $('#prefCalls').checked = wanted(); $('#callsRow').hidden = !key; });
socket.on('hello', h => { key = h.push || ''; if (able() && wanted()) setTimeout(() => tell().catch(() => {}), 1500); }); // addresses change now and then
navigator.serviceWorker?.addEventListener('message', e => { const code = e.data?.join; if (code && code !== S.roomCode) emit('join:open', code); });

/** Once, in somebody else's room, when you've stayed for a while. */
let timer = 0;
on('room:entered', () => {
  clearTimeout(timer);
  if (!able() || Notification.permission === 'denied' || wanted() || store.get('jam:callask') === '1') return;
  timer = setTimeout(() => {
    if (!S.room || S.role === 'owner' || document.hidden) return;
    store.set('jam:callask', '1');
    toast(`Want a call when ${S.room.hostName || 'they'} jam${S.room.hostName ? 's' : ''} again?`, { action: { label: 'Call me', run: turnOn }, ms: 12000 });
  }, 45000);
});
on('room:left', () => clearTimeout(timer));

// ---------- calling ----------
const dialog = dialogSetup($('#callDialog'));
export const canCall = () => S.isCtl && !!key && !S.offline;
on('call:open', async () => {
  $('#callList').replaceChildren(el('li', 'muted', 'Looking…'));
  $('#callAll').hidden = true;
  dialog.showModal();
  const { people = [] } = await ask('call:list') || {};
  const ready = people.filter(p => p.can);
  $('#callAll').hidden = !ready.length;
  $('#callAll').onclick = () => ring(null);
  $('#callList').replaceChildren(...(people.length ? people.map(p => el('li', 'person', face(p, 40), el('span', 'grow', el('b', 'cut', p.name), el('span', 'cut', p.can ? `Was here ${ago(p.at)}` : 'Hasn’t turned calls on')), p.can ? btn('btn small', 'Call', () => ring([p.id])) : ''))
    : [el('li', 'muted', 'Nobody yet. People who’ve been in a room you started show up here, and you can call them back later.')]));
});
async function ring(to) {
  const r = await ask('call:ring', { to });
  if (!r?.ok) return toast(r?.error || 'Couldn’t call right now.', { ms: 6000 });
  toast(!r.sent ? 'They were called a moment ago. Give them half an hour.' : r.sent === 1 ? 'Called. They only have to tap.' : `Called ${r.sent} people. They only have to tap.`, { ms: 5000 });
  if (!to) dialog.close();
}
$('#inviteCall').onclick = () => { $('#inviteDialog').close(); emit('call:open'); };
on('render', () => { $('#inviteCall').hidden = !canCall(); });

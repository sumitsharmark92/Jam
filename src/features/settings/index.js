// Room settings (hosts), your own preferences, and the listening options for this device.
// Sends: calm:change. Listens: settings:open, listening:open, listening:sound, engine:slept, room:left, tick
import { awayOn, setAway } from '../../engine/away.js';
import './settings.css';
import { $, $$, btn, confirmDialog, dialogSetup, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { ask, reply, socket } from '../../core/socket.js';
import { clockInfo } from '../../core/clock.js';
import { tint } from '../../ui/art.js';
import { toast } from '../../ui/toast.js';
import { store } from '../../utils/storage.js';
import { isIOS } from '../../utils/links.js';
import { isPlaying, local, nowPlaying, setDelay, setRemote, setSleep, soundAgain, stopForMe, syncInfo } from '../../engine/index.js';
import { setTaste, tasteOn } from '../picks/index.js';
import { openness, setFriendPrefs, showing } from '../friends/store.js';

const dialog = dialogSetup($('#settingsDialog'));
const NOTES = { private: 'Anyone who has the link or the code.', public: 'Listed under “Open rooms” on Home, so strangers can come in. The music stays with you, unless you change that below.', locked: 'Only people who’ve been in this room before.' };
const privacy = () => $('input[name="privacy"]:checked')?.value || 'private';
const showNote = () => setText($('#privacyNote'), NOTES[privacy()]);
// Friends may do everything with the music. Strangers may not, unless the host says so: these follow the choice until Save.
let wasPublic = false;
$$('input[name="privacy"]').forEach(r => r.addEventListener('change', () => {
  showNote();
  const strangers = privacy() === 'public';
  if (strangers !== wasPublic) for (const k of ['play', 'reorder', 'games']) $(`[data-perm="${k}"]`).checked = !strangers;
  wasPublic = strangers;
}));

const calm = v => document.body.classList.toggle('calm', v);
calm(store.get('jam:calm') === '1');
$('#prefCalm').onchange = e => { store.set('jam:calm', e.target.checked ? '1' : '0'); calm(e.target.checked); emit('calm:change'); };
$('#prefTaste').onchange = e => setTaste(e.target.checked);
$('#prefShow').onchange = e => setFriendPrefs({ show: e.target.checked });
$('#prefOpen').onchange = e => setFriendPrefs({ open: e.target.checked });
$('#prefNotify').onchange = async e => {
  if (e.target.checked && (!window.Notification || (await Notification.requestPermission()) !== 'granted')) { e.target.checked = false; return toast(window.Notification ? 'Notifications are blocked. Allow them in your browser’s site settings.' : 'This browser can’t show notifications.', { ms: 6000 }); }
  store.set('jam:notify', e.target.checked ? '1' : '0');
};

async function bans() {
  const r = await ask('room:moderation');
  $('#banList').replaceChildren(...(r?.banned?.length ? r.banned.map(b => el('li', null, b.name, btn('btn small', 'Let back in', async () => { reply(await ask('user:unban', { pid: b.pid })); bans(); }, { aria: `Let ${b.name} back in` }))) : [el('li', 'muted', 'Nobody')]));
}
function diag() {
  const c = clockInfo(), i = syncInfo();
  const rows = [['Server', socket.connected ? 'Connected' : 'Reconnecting'], ['Round trip', c.rtt != null ? `${c.rtt} ms` : 'Not measured yet'], ['Clock difference', `${c.offset} ms`], ['Distance from the room', i.kind ? `${i.drift} ms` : 'Nothing playing'], ['Next song', i.ready ? 'Loaded on this device' : 'Not loaded yet'], ['Call relay (TURN)', S.config.turn ? 'On' : 'Off']];
  $('#diag').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', null, k), el('dd', 'num', v)]));
}
function open() {
  const r = S.room;
  if (!r) return;
  $('.host-part').hidden = !S.isCtl;
  $('#settingsGuest').hidden = S.isCtl;
  setText($('#settingsTitle'), S.isCtl ? 'Room settings' : 'Settings');
  $('#setName').value = r.name;
  $('#setDesc').value = r.settings.description;
  const p = r.settings.locked ? 'locked' : r.settings.public ? 'public' : 'private';
  $$('input[name="privacy"]').forEach(x => { x.checked = x.value === p; });
  $$('input[name="theme"]').forEach(x => { x.checked = x.value === r.theme; });
  showNote();
  wasPublic = p === 'public';
  $('#setPocket').checked = r.settings.source === 'audio';
  $('#setAutoplay').checked = r.settings.autoplay;
  $('#setTurns').checked = r.settings.turns;
  $('#setApproval').checked = r.settings.approval;
  $$('[data-perm]').forEach(x => { x.checked = r.settings.perms[x.dataset.perm] === 'everyone'; });
  $('#setCapacity').value = r.settings.capacity;
  $('#prefCalm').checked = store.get('jam:calm') === '1';
  $('#prefTaste').checked = tasteOn();
  $('#prefShow').checked = showing();
  $('#prefOpen').checked = openness() === 'join';
  $('#prefNotify').checked = store.get('jam:notify') === '1';
  if (S.isCtl) bans();
  diag();
  dialog.showModal();
}
on('settings:open', open);
// Try a colour straight away; it goes back if you don't save.
$$('input[name="theme"]').forEach(x => x.addEventListener('change', () => tint(nowPlaying(), x.value)));
dialog.addEventListener('close', () => { if (S.room) tint(nowPlaying(), S.room.theme); });
$('#settingsForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!S.isCtl) return dialog.close();
  const p = privacy(), theme = $('input[name="theme"]:checked')?.value || 'auto';
  const r = await ask('room:settings', {
    name: $('#setName').value.trim(), description: $('#setDesc').value.trim(), theme, public: p === 'public', locked: p === 'locked', source: $('#setPocket').checked ? 'audio' : 'any',
    autoplay: $('#setAutoplay').checked, turns: $('#setTurns').checked, approval: $('#setApproval').checked, capacity: Number($('#setCapacity').value) || 50,
    perms: Object.fromEntries($$('[data-perm]').map(x => [x.dataset.perm, x.checked ? 'everyone' : 'hosts'])),
  });
  if (!r?.ok) return reply(r);
  S.room.theme = theme;
  dialog.close();
  toast('Room settings saved');
});
$('#endRoom').onclick = async () => { if (await confirmDialog({ title: 'End this room?', text: 'Everyone is sent home and the code stops working.', yes: 'End room', danger: true })) ask('room:end').then(reply); };
on('room:left', () => { if (dialog.open) dialog.close(); if (listen.open) listen.close(); });

// ---------- listening on this device ----------
const listen = dialogSetup($('#listenDialog'));
$$('.ios-only').forEach(x => { x.hidden = !isIOS; });
$$('.android-only').forEach(x => { x.hidden = !/Android/i.test(navigator.userAgent); });
$('#pauseMe').onclick = () => { stopForMe('me'); listen.close(); };
function drawListen() {
  $('#pauseMe').disabled = !!local.stopped || local.remote || !isPlaying();
  const i = syncInfo(), m = nowPlaying();
  setText($('#listenSync'), local.remote ? 'This device is a remote.' : local.stopped ? 'Paused for you.' : !m || !isPlaying() ? 'Nothing is playing right now.' : m.live ? 'Live radio. Stations can differ by a few seconds between phones.' : `In step with the room, within ${Math.max(1, Math.abs(i.drift))} ms.${i.ready ? ' The next song is already on this device.' : ''}`);
  const v = local.sleepAfterSong ? 'song' : local.sleepAt ? 'time' : '0';
  $$('#sleepChips .chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.v === v || (v === 'time' && c.dataset.v === sleepPick))));
  setText($('#sleepNote'), local.sleepAt ? `Stops for you in ${Math.max(1, Math.ceil((local.sleepAt - Date.now()) / 60000))} min.` : local.sleepAfterSong ? 'Stops for you when this song ends.' : 'Stops the music just for you.');
  $('#delay').value = local.delay;
  $('#delay').style.setProperty('--fill', `${(local.delay + 400) / 8}%`);
  setText($('#delayText'), local.delay ? `Playing ${Math.abs(local.delay)} ms ${local.delay > 0 ? 'earlier, to make up for a slow speaker' : 'later'}` : 'No shift. Move it until this speaker matches the others.');
  $('#remoteOnly').checked = local.remote;
  $('#awayMusic').checked = awayOn();
}
let sleepPick = '0';
$('#sleepChips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; sleepPick = b.dataset.v; setSleep(b.dataset.v === 'song' ? 'song' : Number(b.dataset.v)); drawListen(); });
$('#delay').oninput = e => { setDelay(Number(e.target.value)); drawListen(); };
$('#delayLess').onclick = () => { setDelay(local.delay - 20); drawListen(); };
$('#delayMore').onclick = () => { setDelay(local.delay + 20); drawListen(); };
$('#soundAgain').onclick = () => { soundAgain(); drawListen(); toast('Started again. Still nothing? Turn up the volume on your earbuds or speaker.', { ms: 6000 }); };
$('#awayMusic').onchange = e => setAway(e.target.checked);
$('#remoteOnly').onchange = e => { setRemote(e.target.checked); drawListen(); };
on('listening:open', () => { drawListen(); listen.showModal(); });
on('listening:sound', () => setRemote(false));
on('tick', () => { if (listen.open) drawListen(); if (dialog.open && $('#diag').offsetParent) diag(); });
on('engine:slept', () => toast('Sleep timer: paused for you. Good night.', { ms: 6000 }));

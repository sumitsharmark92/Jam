// Watching a film everyone already has. Each person picks the file on their own device; only its name and length
// go to the room. Full screen keeps the chat and the reactions, and subtitles are your own.
// Listens: film:open, render, engine:change, engine:failed, chat:message, room:left
import './film.css';
import { $, confirmDialog, dialogSetup, el, setIcon, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { S, can } from '../../core/state.js';
import { reply } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { nameColor } from '../../ui/faces.js';
import { isIOS } from '../../utils/links.js';
import { again, isPlaying, local, nowPlaying, pressEveryone, pressMe } from '../../engine/index.js';
import { filmTitle, getCopy, lookAtFilm, toVtt, useCopy } from '../../engine/copies.js';
import { songId } from '../../engine/file-info.js';
import { fileVideo as video } from '../../engine/video.js';
import { addSongs } from '../songs/index.js';

const dialog = dialogSetup($('#filmDialog')), input = $('#filmFile'), stage = $('#stage');
let wanted = null; // the film I'm picking my copy of; null when I'm starting one

const film = () => { const m = nowPlaying(); return m?.src === 'copy' ? m : null; };
const wide = () => document.fullscreenElement === stage;
on('film:open', () => { $('#filmError').textContent = ''; dialog.showModal(); });
$('#filmStart').onclick = () => { wanted = null; input.click(); };
$('#filmChoose').onclick = () => { wanted = film(); input.click(); };

const apart = s => { const m = Math.floor(s / 60); return m ? `${m} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`; };
input.onchange = async () => {
  const [file] = input.files;
  input.value = '';
  if (!file) return;
  const say = text => { if (dialog.open) $('#filmError').textContent = text; else toast(text, { ms: 6000 }); };
  const { duration, picture } = await lookAtFilm(file);
  if (!duration || !picture) return say(duration ? 'This browser can play the sound of that file, but not its picture. An MP4 (H.264) works everywhere.' : 'This browser can’t play that file. An MP4 (H.264) works everywhere.');
  if (wanted) {
    const diff = duration - wanted.duration;
    if (Math.abs(diff) > 2 && !await confirmDialog({ title: 'Is this the same film?', text: `Your copy is ${apart(Math.abs(diff))} ${diff > 0 ? 'longer' : 'shorter'}. With another cut, you’d see different scenes at the same time.`, yes: 'Use it anyway' })) return;
    useCopy(wanted.ref, file);
    return again();
  }
  const ref = await songId(file);
  useCopy(ref, file);
  if (await addSongs({ src: 'copy', ref, title: filmTitle(file.name), duration }, can('play') ? 'now' : 'queue')) dialog.close();
};

// ---------- on the stage ----------
function draw() {
  const m = nowPlaying(), need = !!film() && !getCopy(m.ref), shown = m?.type === 'video' && !need;
  $('#filmPick').hidden = !need;
  $('#filmBar').hidden = !shown;
  if (need) { setText($('#filmWho'), m.byPid === S.myPid ? 'You' : m.by || 'A friend'); setText($('#filmWhat'), `${m.byPid === S.myPid ? 'are' : 'is'} playing “${m.title}”.`); }
  const playing = isPlaying() && !local.stopped;
  setIcon($('#filmPlay'), playing ? 'pause' : 'play');
  $('#filmPlay').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  if (!shown && wide()) document.exitFullscreen().catch(() => {});
}
on('render', draw);
on('engine:change', draw);
on('copy:ready', draw);
$('#filmPlay').onclick = async () => (can('play') ? reply(await pressEveryone()) : pressMe()); // as in the room: for everyone, or just me
$('#filmWide').onclick = () => {
  if (wide()) return document.exitFullscreen();
  if (stage.requestFullscreen && !isIOS) stage.requestFullscreen().then(() => window.screen.orientation?.lock?.('landscape')).catch(() => {}); else video.webkitEnterFullscreen?.();
};
document.addEventListener('fullscreenchange', () => { $('#filmWide').setAttribute('aria-label', wide() ? 'Leave full screen' : 'Full screen'); $('#filmChat').replaceChildren(); });
on('chat:message', ({ m, history }) => {
  if (m.system || history || !wide()) return;
  const who = el('b', null, `${m.name} `), line = el('p', null, who, m.text);
  who.style.color = nameColor(m);
  $('#filmChat').append(line);
  while ($('#filmChat').children.length > 3) $('#filmChat').firstChild.remove();
  setTimeout(() => line.remove(), 9000);
});

// ---------- subtitles, only for me ----------
$('#filmSubs').onclick = () => {
  const old = video.querySelector('track');
  if (old) { old.remove(); $('#filmSubs').removeAttribute('aria-pressed'); return; }
  $('#subsFile').click();
};
$('#subsFile').onchange = async e => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  const bytes = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
  const track = el('track');
  track.kind = 'subtitles'; track.label = 'Mine'; track.default = true;
  track.src = `data:text/vtt;charset=utf-8,${encodeURIComponent(toVtt(text))}`;
  video.querySelector('track')?.remove();
  video.append(track);
  track.track.mode = 'showing';
  $('#filmSubs').setAttribute('aria-pressed', 'true');
};
on('room:left', () => { video.querySelector('track')?.remove(); $('#filmSubs').removeAttribute('aria-pressed'); });
export const canStartFilm = () => can('add');

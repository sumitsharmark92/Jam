// Room recap: the poster of the night, a picture to share. Also shown when you leave a room.
// Listens: recap:open, leave:request (answers it). Sends: room:leave
import './recap.css';
import { $, dialogSetup, el } from '../../ui/dom.js';
import { highOf, slotOf } from '../../ui/bars.js';
import { colourOf, lookOf } from '../../ui/faces.js';
import { letters, soften } from '../../ui/glow.js';
import { S } from '../../core/state.js';
import { on, emit } from '../../core/bus.js';
import { ask, reply } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { fmt } from '../../utils/format.js';
import { loadPicture } from '../../utils/pictures.js';

const FONT = 'Archivo, Anek, system-ui, sans-serif';
const dialog = dialogSetup($('#recapDialog'));
let data = null;

on('recap:open', () => open());

const cleanTitle = t => String(t).replace(/\s*[([][^)\]]*(official|video|lyric|audio|hd|4k)[^)\]]*[)\]]/gi, '').trim() || t;
function wrap(x, text, maxW, maxLines) {
  const lines = [];
  let line = '';
  for (const w of String(text).split(/\s+/)) {
    const test = line ? `${line} ${w}` : w;
    if (x.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    let l = lines[maxLines - 1];
    while (x.measureText(l + '…').width > maxW && l.length) l = l.slice(0, -1);
    lines[maxLines - 1] = l + '…';
  }
  return lines;
}

const picture = src => new Promise(done => { if (!src) return done(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => done(i); loadPicture(i, src, () => done(null)); setTimeout(() => done(null), 8000); });

/** The poster of the night: its song's cover, everybody who was there as a bar of light, and the numbers. */
async function draw(r) {
  const c = $('#recapCanvas'), x = c.getContext('2d'), W = c.width, H = c.height, L = 64, FLOOR = 812, wide = W - L * 2;
  const set = (weight, size, stretch = 'normal') => { x.font = `${weight} ${size}px ${FONT}`; x.fontStretch = stretch; x.letterSpacing = stretch === 'normal' ? '0px' : `${(-size * 0.03).toFixed(1)}px`; };
  try { await document.fonts.load('800 120px Archivo'); } catch { /* system font */ }
  const who = [...new Map((S.room?.users || []).map(u => [u.pid, u])).values()].sort((a, b) => (b.pid === S.myPid) - (a.pid === S.myPid)).slice(0, 7), n = who.length;
  const [own, mark, ...lights] = await Promise.all([picture(r.topSong && ([S.room.media, ...(S.room.history || []), ...S.room.queue].find(m => m?.title === r.topSong.title)?.artBig || r.topSong.art)), picture('/icons/mark.webp'), ...who.map(u => picture(`/stage/bar-${lookOf(u) + 1}.webp`))]);
  const top = r.topSong || { title: r.room }, art = own || letters(top), aw = art.naturalWidth || art.width, ah = art.naturalHeight || art.height, k = W / Math.min(aw, ah);
  x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; x.textBaseline = 'alphabetic'; x.textAlign = 'left'; x.imageSmoothingQuality = 'high';
  // The cover fills the top and melts into its own light, as it did in the room.
  x.fillStyle = '#080a16'; x.fillRect(0, 0, W, H);
  x.globalAlpha = 0.66; x.drawImage(soften(own || letters(top, true), 24, 48, 4), -W * 0.1, -H * 0.05, W * 1.2, H * 1.1); x.globalAlpha = 1;
  const deep = x.createLinearGradient(0, 0, 0, H); deep.addColorStop(0, 'rgb(8 10 22 / .1)'); deep.addColorStop(0.62, 'rgb(8 10 22 / .74)'); deep.addColorStop(1, 'rgb(8 10 22 / .92)');
  x.fillStyle = deep; x.fillRect(0, 0, W, H);
  const cover = document.createElement('canvas'); cover.width = cover.height = W;
  const y = cover.getContext('2d'), melt = y.createLinearGradient(0, 0, 0, W); melt.addColorStop(0.5, '#000'); melt.addColorStop(0.94, 'transparent');
  y.imageSmoothingQuality = 'high'; y.drawImage(art, (W - aw * k) / 2, (W - ah * k) / 2, aw * k, ah * k); y.globalCompositeOperation = 'destination-in'; y.fillStyle = melt; y.fillRect(0, 0, W, W);
  x.drawImage(cover, 0, 0);
  // Everybody's light, high at the sides and low in the middle
  const w = Math.min(140, wide / (n + 0.18 * (n - 1))), gap = w * 0.18, x0 = (W - (n * w + (n - 1) * gap)) / 2, foot = w * 0.5833;
  who.forEach((u, i) => {
    const at = slotOf(i, n), high = Math.max(w * 1.98, Math.min(470, w * 4.05) * highOf(at, n)), left = x0 + at * (w + gap), top = FLOOR - high, light = lights[i];
    const spill = x.createRadialGradient(left + w / 2, FLOOR, 0, left + w / 2, FLOOR, w * 1.1); spill.addColorStop(0, colourOf(u)); spill.addColorStop(1, 'transparent');
    x.globalAlpha = 0.55; x.fillStyle = spill; x.fillRect(left - w, FLOOR - 6, w * 3, w * 1.2); x.globalAlpha = 1;
    x.save(); x.shadowColor = colourOf(u); x.shadowBlur = w * 0.7; x.fillStyle = colourOf(u); x.beginPath(); x.roundRect(left + 2, top + 2, w - 4, high - 4, w / 2); x.fill(); x.restore();
    if (light) { x.drawImage(light, 0, 0, 192, ((high - foot) / w) * 192, left, top, w, high - foot + 1); x.drawImage(light, 0, 848, 192, 112, left, FLOOR - foot, w, foot); }
    x.textAlign = 'center'; x.fillStyle = '#0a0810'; set(750, w * 0.235, 'semi-condensed'); x.fillText(wrap(x, u.name.split(/\s+/)[0], w - 14, 1)[0], left + w / 2, top + w * 1.2); x.textAlign = 'left';
  });
  // Whose room, when, and the numbers
  let size = 104;
  set(800, size, 'semi-expanded'); while (size > 58 && x.measureText(r.room).width > wide) set(800, size -= 4, 'semi-expanded');
  x.fillStyle = '#fff'; x.fillText(wrap(x, r.room, wide, 1)[0], L - 3, 962);
  set(600, 34); x.fillStyle = 'rgb(255 255 255 / .88)';
  x.fillText(wrap(x, [new Date().toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }), r.topSong && `most played: ${cleanTitle(r.topSong.title)}`].filter(Boolean).join(', '), wide, 1)[0], L, 1014);
  const stats = [[r.minutes, r.minutes === 1 ? 'minute' : 'minutes'], [r.songs, r.songs === 1 ? 'song' : 'songs'], [r.people, r.people === 1 ? 'person' : 'people'], [r.messages, r.messages === 1 ? 'message' : 'messages']], col = wide / 4;
  stats.forEach(([v, label], i) => { set(800, String(v).length > 3 ? 64 : 84, 'semi-expanded'); x.fillStyle = '#fff'; x.fillText(String(v), L + i * col, 1124); set(600, 32); x.fillStyle = 'rgb(255 255 255 / .88)'; x.fillText(label, L + i * col, 1164); });
  const extras = [r.moment && `Best moment: ${fmt(r.moment.at)} of ${cleanTitle(r.moment.title)} ${r.moment.emoji}`, [r.topDj && `Most songs by ${r.topDj}`, r.champion && `Guess the song: ${r.champion}`, r.reactionCount && `${r.topReaction || ''} ${r.reactionCount} reactions`].filter(Boolean).join(',  ')].filter(Boolean);
  set(620, 32); x.fillStyle = '#fff';
  extras.forEach((t, i) => x.fillText(wrap(x, t, wide, 1)[0], L, 1218 + i * 42));
  if (mark) x.drawImage(mark, L - 6, H - 74, 58, 58);
  set(780, 38, 'semi-expanded'); x.fillText('OneMeet', L + 62, H - 32);
  set(600, 30); x.textAlign = 'right'; x.fillStyle = 'rgb(255 255 255 / .88)'; x.fillText(location.host, W - L, H - 32); x.textAlign = 'left';
}

async function open({ leaving = false } = {}) {
  const r = await ask('room:recap', {});
  if (!r?.ok) { if (leaving) emit('room:leave'); else reply(r); return; }
  data = r.recap;
  if (leaving && !data.songs) return emit('room:leave'); // nothing to recap yet
  await draw(data);
  $('#recapLeave').hidden = !leaving;
  $('#recapTitle').textContent = leaving ? 'Before you go' : 'Your room so far';
  dialog.showModal();
}
on('leave:request', () => { open({ leaving: true }); return true; });

$('#recapLeave').onclick = () => { dialog.close(); emit('room:leave'); };
const blob = () => new Promise(res => $('#recapCanvas').toBlob(res, 'image/png'));
const fileName = () => `onemeet-${data?.code || 'recap'}.png`;
async function download() {
  const a = el('a');
  a.href = URL.createObjectURL(await blob()); a.download = fileName();
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
$('#recapDownload').onclick = download;
$('#recapShare').onclick = async () => {
  const file = new File([await blob()], fileName(), { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Our OneMeet recap', text: `${data.room}: ${data.songs} songs, ${data.minutes} minutes together.` }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  await download();
  toast('Saved the image. Share it anywhere.');
};

// Room recap: the ticket of the night, a picture to share. Also shown when you leave a room.
// Listens: recap:open, leave:request (answers it). Sends: room:leave
import './recap.css';
import { $, dialogSetup, el } from '../../ui/dom.js';
import { figureOf } from '../../ui/faces.js';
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

/** One of the app's own colours, as the page shows it right now. */
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const picture = src => new Promise(done => { if (!src) return done(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => done(i); loadPicture(i, src, () => done(null)); setTimeout(() => done(null), 8000); });

/** The ticket of the night: the hall in the colours of its song, who was there, and a stub with the numbers. */
async function draw(r) {
  const c = $('#recapCanvas'), x = c.getContext('2d'), W = c.width, H = c.height, L = 72, CUT = 812;
  const set = (weight, size, stretch = 'semi-expanded') => { x.font = `${weight} ${size}px ${FONT}`; x.fontStretch = stretch; x.letterSpacing = stretch === 'normal' ? '0px' : `${(-size * 0.028).toFixed(1)}px`; };
  try { await document.fonts.load('740 120px Archivo'); } catch { /* system font */ }
  const who = [...new Map((S.room?.users || []).map(u => [u.pid, u])).values()].slice(0, 7);
  const [art, hall, ...figures] = await Promise.all([picture(r.topSong?.art), picture('/stage/stage.webp'), ...who.map(u => picture(figureOf(u)))]);
  x.globalCompositeOperation = 'source-over'; x.textBaseline = 'alphabetic'; x.textAlign = 'left';
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  // The hall, lit from both sides
  if (hall) {
    const k = 1.1; // the photo's own screen lies behind the cover
    x.drawImage(hall, W / 2 - 511.5 * k, 66 - 382 * k, 1024 * k, 1536 * k);
    x.globalCompositeOperation = 'multiply';
    const g = x.createLinearGradient(W * 0.2, 0, W * 0.8, 0); g.addColorStop(0, css('--a')); g.addColorStop(1, css('--b'));
    x.fillStyle = g; x.fillRect(0, 0, W, CUT);
    x.globalCompositeOperation = 'source-over';
  }
  const size = 470, left = (W - size) / 2;
  if (art) x.drawImage(art, left, 66, size, size); else { const g = x.createLinearGradient(left, 66, left + size, 66 + size); g.addColorStop(0, css('--a')); g.addColorStop(1, css('--b')); x.fillStyle = g; x.fillRect(left, 66, size, size); set(760, 200); x.fillStyle = '#fff'; x.textAlign = 'center'; x.fillText((cleanTitle(r.topSong?.title || r.room)[0] || 'H').toUpperCase(), W / 2, 66 + size / 2 + 72); x.textAlign = 'left'; }
  const dark = x.createLinearGradient(0, CUT - 170, 0, CUT); dark.addColorStop(0, 'rgba(0,0,0,0)'); dark.addColorStop(1, '#000');
  x.fillStyle = dark; x.fillRect(0, CUT - 170, W, 170);
  const gap = Math.min(150, (W - 260) / Math.max(1, figures.length));
  figures.forEach((f, i) => { if (f) x.drawImage(f, W / 2 + (i - (figures.length - 1) / 2) * gap - 130, CUT - 262 - (i % 2 ? 34 : 0), 260, 260); });
  const fade = x.createLinearGradient(0, CUT - 70, 0, CUT); fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, '#17171b');
  x.fillStyle = fade; x.fillRect(0, CUT - 70, W, 70);
  // The stub
  x.fillStyle = '#17171b'; x.fillRect(0, CUT, W, H - CUT);
  x.strokeStyle = 'rgba(255,255,255,.3)'; x.lineWidth = 4; x.setLineDash([16, 14]); x.beginPath(); x.moveTo(44, CUT); x.lineTo(W - 44, CUT); x.stroke(); x.setLineDash([]);
  x.fillStyle = '#000'; for (const hx of [0, W]) { x.beginPath(); x.arc(hx, CUT, 30, 0, 7); x.fill(); }
  const soft = 'rgba(255,255,255,.72)';
  set(740, 82); x.fillStyle = '#fff';
  const [name] = wrap(x, r.room, W - L * 2, 1);
  x.fillText(name, L, CUT + 116);
  set(560, 33, 'normal'); x.fillStyle = soft;
  x.fillText(wrap(x, [new Date().toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }), r.topSong && `most played: ${cleanTitle(r.topSong.title)}`].filter(Boolean).join(', '), W - L * 2, 1)[0], L, CUT + 168);
  const stats = [[r.minutes, r.minutes === 1 ? 'minute' : 'minutes'], [r.songs, r.songs === 1 ? 'song' : 'songs'], [r.people, r.people === 1 ? 'person' : 'people'], [r.messages, r.messages === 1 ? 'message' : 'messages']], col = (W - L * 2) / 4;
  stats.forEach(([n, label], i) => { set(740, String(n).length > 3 ? 62 : 84); x.fillStyle = '#fff'; x.fillText(String(n), L + i * col, CUT + 290); set(560, 31, 'normal'); x.fillStyle = soft; x.fillText(label, L + i * col, CUT + 332); });
  const extras = [r.moment && `Best moment: ${fmt(r.moment.at)} of ${cleanTitle(r.moment.title)} ${r.moment.emoji}`, [r.topDj && `Top DJ: ${r.topDj}`, r.champion && `Guess the Song: ${r.champion}`, r.reactionCount && `${r.topReaction || ''} ${r.reactionCount} reactions`].filter(Boolean).join(',  ')].filter(Boolean);
  set(600, 31, 'normal'); x.fillStyle = '#fff';
  extras.forEach((t, i) => x.fillText(wrap(x, t, W - L * 2, 1)[0], L, CUT + 382 + i * 40));
  // Foil and barcode
  const y = H - 96, foil = x.createLinearGradient(0, y, W, H);
  ['#7ff5ff', '#a99bff', '#ff9ad5', '#ffe9a3', '#9dffcf', '#8fc7ff', '#d9a6ff'].forEach((v, i) => foil.addColorStop(i / 6, v));
  x.fillStyle = foil; x.fillRect(0, y, W, 96);
  set(800, 44, 'expanded'); x.fillStyle = '#000'; x.fillText('Humtaal', L, y + 63);
  const w = x.measureText('Humtaal').width;
  set(620, 29, 'normal'); x.fillText(location.host, L + w + 26, y + 60);
  for (let i = 0, bx = W - L - 210; i < 44; i++) { const t = 2 + ((i * 7) % 5); if (i % 2 === 0) x.fillRect(bx, y + 22, t, 52); bx += t; if (bx > W - L) break; }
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
const fileName = () => `humtaal-${data?.code || 'recap'}.png`;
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
    try { await navigator.share({ files: [file], title: 'Our Humtaal recap', text: `${data.room}: ${data.songs} songs, ${data.minutes} minutes together.` }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  await download();
  toast('Saved the image. Share it anywhere.');
};

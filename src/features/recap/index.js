// Room recap: a shareable picture of the session. Also shown when you leave a room.
// Listens: recap:open, leave:request (answers it). Sends: room:leave
import './recap.css';
import { $, dialogSetup, el } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { ask, reply } from '../../core/socket.js';
import { toast } from '../../ui/toast.js';
import { fmt } from '../../utils/format.js';
import { loadPicture } from '../../utils/pictures.js';

const FONT = 'Bricolage, system-ui, sans-serif';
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
const css = name => getComputedStyle(document.body).getPropertyValue(name).trim();
const color = v => { const d = document.createElement('canvas').getContext('2d'); d.fillStyle = v; return d.fillStyle; };
const paint = l => { const h = css('--h'), c = Number(css('--c')); return color(`oklch(${l}% ${(c * (l < 40 ? 0.45 : 1)).toFixed(3)} ${h})`); };
const picture = src => new Promise(done => { if (!src) return done(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => done(i); loadPicture(i, src, () => done(null)); setTimeout(() => done(null), 8000); });

async function draw(r) {
  const c = $('#recapCanvas'), x = c.getContext('2d');
  const W = c.width, H = c.height, L = 80;
  const set = (weight, size, stretch = 'condensed') => { x.font = `${weight} ${size}px ${FONT}`; x.fontStretch = stretch; };
  try { await document.fonts.load(`800 120px ${FONT}`); } catch { /* system font */ }
  const art = await picture(r.topSong?.art);
  const accent = paint(84), text = '#f6f2ea', soft = 'rgba(246,242,234,.72)';
  x.fillStyle = paint(27); x.fillRect(0, 0, W, H);
  x.textBaseline = 'alphabetic';
  // Room name, big and narrow, like the title on a sleeve
  set(800, 132);
  x.fillStyle = text;
  const name = wrap(x, r.room, W - L * 2, 2);
  name.forEach((l, i) => x.fillText(l, L, 190 + i * 122));
  let y = 190 + name.length * 122 - 60;
  set(500, 34, 'normal'); x.fillStyle = soft;
  x.fillText(new Date().toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }), L, y);
  // The song of the night
  y += 60;
  if (r.topSong) {
    const size = 360;
    x.save(); x.beginPath(); x.roundRect(L, y, size, size, 14); x.clip();
    if (art) x.drawImage(art, L, y, size, size); else { x.fillStyle = accent; x.fillRect(L, y, size, size); set(800, 180); x.fillStyle = paint(27); x.fillText((cleanTitle(r.topSong.title)[0] || 'J').toUpperCase(), L + 110, y + 240); }
    x.restore();
    const tx = L + size + 44;
    set(600, 32, 'normal'); x.fillStyle = accent; x.fillText('Most played', tx, y + 40);
    set(800, 68); x.fillStyle = text;
    const t = wrap(x, cleanTitle(r.topSong.title), W - tx - L, 3);
    t.forEach((l, i) => x.fillText(l, tx, y + 112 + i * 66));
    set(500, 34, 'normal'); x.fillStyle = soft;
    if (r.topSong.author) x.fillText(wrap(x, r.topSong.author, W - tx - L, 1)[0], tx, y + 112 + t.length * 66);
    y += size + 80;
  }
  // The line everyone rode together
  x.fillStyle = 'rgba(246,242,234,.2)'; x.fillRect(0, y, W, 8);
  x.fillStyle = accent; x.fillRect(0, y, W * 0.72, 8);
  const heads = Math.min(5, r.people);
  for (let i = 0; i < heads; i++) { x.beginPath(); x.arc(W * 0.72 + (i - (heads - 1) / 2) * 46, y + 4, 36, 0, Math.PI * 2); x.fillStyle = paint(27); x.fill(); x.beginPath(); x.arc(W * 0.72 + (i - (heads - 1) / 2) * 46, y + 4, 29, 0, Math.PI * 2); x.fillStyle = color(`oklch(80% .13 ${(Number(css('--h')) + i * 67) % 360})`); x.fill(); }
  y += 170;
  const stats = [[r.minutes, r.minutes === 1 ? 'minute together' : 'minutes together'], [r.songs, r.songs === 1 ? 'song' : 'songs'], [r.people, r.people === 1 ? 'person' : 'people'], [r.messages, r.messages === 1 ? 'message' : 'messages']];
  stats.forEach(([n, label], i) => {
    const sx = L + (i % 2) * 470, sy = y + Math.floor(i / 2) * 170;
    set(800, 130); x.fillStyle = text; x.fillText(String(n), sx, sy + 40);
    const w = x.measureText(String(n)).width;
    set(500, 36, 'normal'); x.fillStyle = soft; x.fillText(label, sx + w + 18, sy + 40);
  });
  y += 300;
  const extras = [r.topDj && `Top DJ: ${r.topDj}`, r.champion && `Guess the Song: ${r.champion}`, r.reactionCount && `${r.topReaction || ''} ${r.reactionCount} reactions`].filter(Boolean);
  set(600, 36, 'normal'); x.fillStyle = accent;
  if (r.moment) { x.fillText(wrap(x, `Best moment: ${fmt(r.moment.at)} of ${cleanTitle(r.moment.title)} ${r.moment.emoji}`, W - L * 2, 1)[0], L, Math.min(y, H - 190)); y = Math.min(y, H - 190) + 56; }
  x.fillStyle = text;
  if (extras.length) x.fillText(wrap(x, extras.join(',  '), W - L * 2, 1)[0], L, Math.min(y, H - 130));
  set(800, 46); x.fillStyle = accent; x.fillText('Humtaal', L, H - 62);
  const jw = x.measureText('Humtaal').width;
  set(500, 32, 'normal'); x.fillStyle = soft; x.fillText(location.host, L + jw + 22, H - 62);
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

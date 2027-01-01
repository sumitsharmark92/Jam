// The picture of the night: the songs, the names and how long it was, on one image, with one key: Share. It comes when a room ends
// for somebody: because they leave, or because its host ended it. "Room recap" in the room shows how it looks so far.
// Listens: recap:open, leave:request (answers it), room:over ({ by, recap }). Sends: room:leave
import './recap.css';
import { $, dialogSetup, el, setText } from '../../ui/dom.js';
import { on, emit } from '../../core/bus.js';
import { S } from '../../core/state.js';
import { ask, reply } from '../../core/socket.js';
import { slotOf } from '../../ui/capsules.js';
import { colourOf, lookOf } from '../../ui/faces.js';
import { letters, soften } from '../../ui/glow.js';
import { toast } from '../../ui/toast.js';
import { loadPicture } from '../../utils/pictures.js';

const INK = '#f4f1ea', SOFT = 'rgb(244 241 234 / .66)', HAIR = 'rgb(244 241 234 / .16)';
const dialog = dialogSetup($('#recapDialog'));
let data = null;

// ---------- words ----------
const cleanTitle = t => String(t).replace(/\s*[([][^)\]]*(official|video|lyric|audio|hd|4k)[^)\]]*[)\]]/gi, '').trim() || t;
const some = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const howLong = min => [min >= 60 && some(Math.floor(min / 60), 'hour'), (min % 60 || min < 60) && some(min % 60, 'minute')].filter(Boolean).join(' ');
const listOf = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// ---------- the picture ----------
const picture = src => new Promise(done => { if (!src) return done(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => done(i); loadPicture(i, src, () => done(null)); setTimeout(() => done(null), 8000); });
/** What only the room itself knows, taken before it's gone: the sleeve of the song that was heard most, and the room's colour. */
function keep(recap) {
  const top = recap.topSong, r = S.room, known = top && r && [r.media, ...(r.history || []), ...(r.queue || [])].find(m => m?.title === top.title);
  return { ...recap, art: known?.artBig || known?.art || top?.art || '', live: getComputedStyle(document.documentElement).getPropertyValue('--live').trim() || '#ff4d2e' };
}
/** As much of a text as fits. */
function cut(x, text, most) {
  let t = String(text);
  if (x.measureText(t).width <= most) return t;
  while (t && x.measureText(`${t}…`).width > most) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}
/** The light somebody throws around them. All of it comes before the first tube: it must not fall on anybody's figure. */
function spill(x, u, left, foot, w) {
  const c = colourOf(u), light = x.createRadialGradient(left + w / 2, foot - w, 0, left + w / 2, foot - w, w * 2.1);
  light.addColorStop(0, `${c}80`); light.addColorStop(0.46, `${c}2e`); light.addColorStop(1, `${c}00`);
  x.fillStyle = light; x.fillRect(left - w * 2, foot - w * 3.2, w * 5, w * 4.4);
}
/** A tube of light with somebody in it, as in the room: it hangs in from the top of the picture. */
function tube(x, u, figure, left, foot, w) {
  const c = colourOf(u), high = Math.max(w * 4.5, foot + w * 0.5), top = foot - high;
  x.save();
  x.beginPath(); x.roundRect(left, top, w, high, w / 2); x.clip();
  x.fillStyle = '#050407'; x.fillRect(left, top, w, high); x.fillStyle = `${c}30`; x.fillRect(left, top, w, high);
  if (figure) { const h = (w * figure.naturalHeight) / figure.naturalWidth; x.drawImage(figure, left, foot - h, w, h); }
  x.strokeStyle = c;
  for (const [width, alpha] of [[w * 0.3, 0.05], [w * 0.19, 0.07], [w * 0.1, 0.1], [4, 0.5]]) { x.globalAlpha = alpha; x.lineWidth = width; x.beginPath(); x.roundRect(left, top, w, high, w / 2); x.stroke(); }
  x.restore();
}
async function draw(r) {
  const c = $('#recapCanvas'), x = c.getContext('2d'), W = c.width, H = c.height, L = 64, wide = W - L * 2, FOOT = 436;
  const sans = (size, weight = 400) => { x.font = `${weight} ${size}px Geist, system-ui, sans-serif`; x.letterSpacing = '0px'; }, serif = size => { x.font = `560 ${size}px Fraunces, Georgia, serif`; x.letterSpacing = `${(-size * 0.03).toFixed(1)}px`; };
  await Promise.all(['560 90px Fraunces', '400 30px Geist', '500 30px Geist'].map(f => document.fonts.load(f).catch(() => {})));
  const all = (r.who || []).filter(u => u?.name), who = [...all].sort((a, b) => (b.pid === S.myPid) - (a.pid === S.myPid)).slice(0, 7), n = who.length;
  const [own, mark, ...figures] = await Promise.all([picture(r.art), picture('/icons/mark.webp'), ...who.map(u => picture(`/stage/who-${lookOf(u) + 1}.webp`))]);
  x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; x.textBaseline = 'alphabetic'; x.textAlign = 'left'; x.imageSmoothingQuality = 'high';
  // The dark, and on it the light of the song that was heard most
  x.fillStyle = '#07060b'; x.fillRect(0, 0, W, H);
  x.globalAlpha = 0.42; x.drawImage(soften(own || letters(r.topSong || { title: r.room }, true), 24, 48, 4), -W * 0.1, -H * 0.05, W * 1.2, H * 1.1); x.globalAlpha = 1;
  const dark = x.createLinearGradient(0, 0, 0, H); dark.addColorStop(0, 'rgb(7 6 11 / 0)'); dark.addColorStop(0.36, 'rgb(7 6 11 / .6)'); dark.addColorStop(1, 'rgb(7 6 11 / .9)');
  x.fillStyle = dark; x.fillRect(0, 0, W, H);
  // Everybody who was there
  const w = Math.min(148, wide / Math.max(1, n + 0.16 * (n - 1))), gap = w * 0.16, x0 = (W - (n * w + (n - 1) * gap)) / 2, at = i => x0 + slotOf(i, n) * (w + gap);
  who.forEach((u, i) => spill(x, u, at(i), FOOT, w));
  who.forEach((u, i) => tube(x, u, figures[i], at(i), FOOT, w));
  x.textAlign = 'center'; x.fillStyle = INK; sans(Math.min(30, w * 0.215), 500);
  who.forEach((u, i) => x.fillText(cut(x, u.name.split(/\s+/)[0], w + gap * 0.6), at(i) + w / 2, FOOT + 44));
  x.textAlign = 'left';
  // Whose room, when, and how long
  let size = 124;
  serif(size); while (size > 66 && x.measureText(r.room).width > wide) serif(size -= 4);
  x.fillStyle = INK; x.fillText(cut(x, r.room, wide), L - 4, 618);
  sans(34); x.fillStyle = SOFT;
  x.fillText(cut(x, [new Date().toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }), howLong(r.minutes), some(r.songs, 'song'), all.length > n && some(all.length, 'person', 'people')].filter(Boolean).join(',  '), wide), L, 676);
  x.fillStyle = HAIR; x.fillRect(L, 716, wide, 2); x.fillStyle = r.live; x.fillRect(L, 716, 120, 2);
  // What was played
  const list = r.played?.length ? r.played : (r.topSongs || []).map(t => [t.title, t.author]), rows = list.length > 8 ? 7 : 8;
  list.slice(0, rows).forEach(([title, author], i) => {
    const y = 782 + i * 58, by = author ? wide * 0.34 : 0;
    sans(36, 500); x.fillStyle = INK; x.fillText(cut(x, cleanTitle(title), wide - by - 28), L, y);
    if (by) { sans(30); x.fillStyle = SOFT; x.textAlign = 'right'; x.fillText(cut(x, author, by), W - L, y); x.textAlign = 'left'; }
  });
  if (list.length > rows) { sans(32); x.fillStyle = SOFT; x.fillText(`and ${Math.max(r.songs, list.length) - rows} more`, L, 782 + rows * 58); }
  // Where it was
  if (mark) x.drawImage(mark, L - 4, H - 92, 56, 56);
  sans(34, 500); x.fillStyle = INK; x.fillText('OneMeet', L + 64, H - 52);
  sans(30); x.textAlign = 'right'; x.fillStyle = SOFT; x.fillText(location.host, W - L, H - 52); x.textAlign = 'left';
  c.setAttribute('aria-label', `${r.room}: ${howLong(r.minutes)}, ${some(r.songs, 'song')}${n ? `, with ${listOf(who.map(u => (u.pid === S.myPid ? 'you' : u.name)))}` : ''}. Played: ${list.slice(0, rows).map(t => t[0]).join(', ')}.`);
}
async function show(recap, title) {
  data = recap;
  await draw(recap);
  if (data !== recap) return;
  setText($('#recapTitle'), title);
  if (!dialog.open) dialog.showModal();
}

// ---------- when ----------
on('recap:open', async () => { const r = await ask('room:recap', {}); if (r?.ok && S.room) show(keep(r.recap), 'Your room so far'); else reply(r); });
/** They go at once. The picture comes after them. (Asked for before leaving: afterwards the server wouldn't say.) */
on('leave:request', () => {
  const { name } = S.room, answer = ask('room:recap', {}), here = keep({});
  emit('room:leave');
  answer.then(r => { if (r?.ok && r.recap.songs && !S.roomCode) show({ ...r.recap, live: here.live, art: r.recap.topSong?.art || '' }, `You left ${name}`); });
  return true;
});
on('room:over', ({ by, recap }) => { if (recap?.songs) show(keep(recap), `${by} ended the room`); });
on('room:entered', () => { data = null; });

$('#recapShare').onclick = async () => {
  const image = await new Promise(done => $('#recapCanvas').toBlob(done, 'image/png')), name = `onemeet-${data?.code || 'room'}.png`, file = new File([image], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: data.room, text: `${data.room}: ${some(data.songs, 'song')} in ${howLong(data.minutes)}.` }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a');
  a.href = URL.createObjectURL(image); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('The picture is saved. Send it to whoever was there.');
};

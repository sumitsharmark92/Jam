// The page behind an invite link (/r/CODE): the app itself, with this room already written into it. A friend sees whose room it
// is and which song plays there in the very first picture, while the program is still on its way (src/early.js). At its top is a
// card with the same news for WhatsApp, Instagram and others, which show it under the link.
import { readFile } from 'node:fs/promises';
import { comingFirst, inviteButton, inviteWords } from '../shared/invite.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** What stands between the two "card" marks in src/index.html, for this room. */
export const card = ({ title, desc, image, url }) => `<title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <meta property="og:type" content="website"><meta property="og:site_name" content="OneMeet">
  <meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
  <meta property="og:image" content="${esc(image)}"><meta property="og:url" content="${esc(url)}">
  <meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${esc(image)}">`;

/** Writes a room into the app's page. `room`: null when nobody can say right now what it's like; then it only says "You're invited". */
export function write(page, { code, head, room, guest = false, cover = '', now = Date.now() }) {
  page = page.replace(/<!-- card[\s\S]*?<!-- \/card -->/, () => head);
  if (!room) return page;
  const put = (id, html) => { page = page.replace(new RegExp(`(<(\\w+)[^>]* id="${id}"[^>]*>)[^<]*(?=</\\2>)`), (_, open) => open + html); };
  const { host, line } = inviteWords(room, guest), party = room.plan && !room.plan.started, coming = comingFirst(room.plan, now);
  const show = id => { page = page.replace(new RegExp(`(<\\w+[^>]* id="${id}"[^>]*) hidden>`), '$1>'); };
  // data-room: src/features/join takes it from here. data-quiet: nothing plays, so the glasses have the whole place.
  // data-at: when a party starts. What day that is only the phone can say (src/early.js): it knows its own time zone.
  page = page.replace('<dialog id="joinDialog"', open => `${open} data-room="${esc(code)}"${party ? ` data-at="${Number(room.plan.at)}"` : room.now ? '' : ' data-quiet'}`);
  put('joinHost', esc(host));
  put('joinName', esc(room.name));
  put('joinGo', inviteButton(coming, guest));
  if (party) { // its day hangs where the cover would, and every button is where it stays
    page = page.replace('class="hall" id="joinHall"', 'class="hall dated" id="joinHall"');
    show('joinDate'); show('joinComing');
    if (coming) show('joinIn');
  } else {
    put('joinLine', esc(line));
    if (cover) put('joinCover', `<span class="pic"><img src="${esc(cover)}" alt="" fetchpriority="high" draggable="false"></span>`);
  }
  return page;
}

/** The app's page as the build made it, or '' where it isn't. */
export const builtPage = () => readFile(new URL('../dist/index.html', import.meta.url), 'utf8').catch(() => '');
/** Without it, a small page takes people there. */
export const leadOn = (head, to) => `<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  ${head}
  <meta name="theme-color" content="#080a16"><meta http-equiv="refresh" content="0;url=${esc(to)}">
</head><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#080a16;color:#fff;font:18px system-ui,sans-serif">
<p>Opening OneMeet… <a style="color:#fff" href="${esc(to)}">Continue</a></p>
</body></html>`;

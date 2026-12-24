// Is the site up, with everything behind it? GitHub asks a few times a day (.github/workflows/up.yml). When something is wrong,
// this opens an issue for the owner, and GitHub sends an email about it. Once all is well again, the issue closes by itself.
//   node tests/up.mjs https://sumit-labs.me      only says it, here (a live server that the page doesn't name goes behind it)
const [SITE, LIVE] = [process.argv[2] || 'http://localhost:3000', process.argv[3] || ''].map(a => a.replace(/\/$/, ''));
const PATIENCE = Number(process.env.PATIENCE || 240); // seconds: the live server may be asleep, or just getting an update
const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_OWNER: owner, GITHUB_API_URL: github = 'https://api.github.com' } = process.env;
const TITLE = 'Something is wrong with the site';

const wait = ms => new Promise(r => setTimeout(r, ms));
const get = url => fetch(url, { signal: AbortSignal.timeout(20000) });
const json = url => get(url).then(r => r.json()).catch(() => null);

/** What's wrong right now, in words. */
async function troubles() {
  let page;
  try {
    const r = await get(SITE);
    if (!r.ok) return [`The website answers with an error (${r.status}).`];
    page = await r.text();
  } catch (e) { return [`The website doesn’t answer (${e.cause?.code || e.message}).`]; }
  const live = LIVE || /<meta name="jam-live-url" content="([^"]*)"/.exec(page)?.[1] || SITE, wrong = [];
  const [r, web, config] = await Promise.all([`${live}/readyz`, `${SITE}/readyz`, `${SITE}/api/config`].map(json));
  if (!r?.version) return ['The live server doesn’t answer, so nobody can open a room or write.'];
  if (web?.live && !web.live.ok) wrong.push(`Visitors of the website don’t get through to the live server: ${web.live.why}.`);
  if (!r.ok) wrong.push(`The storage for rooms doesn’t take anything (${r.storage}). Rooms carry on, but a restart would end them now.`);
  if (r.accounts && !r.saving?.on) wrong.push('The live server doesn’t save any history: SUPABASE_RECORD_KEY isn’t set there.');
  if (r.saving?.on && !r.saving.ok) wrong.push('The live server can’t save what people write and play, so the database doesn’t answer. After a quiet week Supabase pauses it: open the project there and press Resume. Nothing is lost meanwhile, as long as the live server runs.');
  if (config?.version !== r.version) wrong.push(`The website runs version ${config?.version}, and the live server ${r.version}. Both should be the same, so one of the two updates didn’t go through.`);
  return wrong;
}

/** One issue for as long as something is wrong, so one email when it breaks and one when it's fine again. */
async function tell(wrong) {
  const api = async (path, method = 'GET', body) => {
    const r = await fetch(`${github}/repos/${repo}/issues${path}`, { method, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }, body: body && JSON.stringify(body) });
    if (!r.ok) throw new Error(`GitHub says ${r.status} to ${method} ${path}`);
    return r.json();
  };
  const issue = (await api('?state=open&per_page=100')).find(i => i.title === TITLE && i.user?.login === 'github-actions[bot]'); // (anyone may open an issue with this title)
  if (wrong.length && !issue) {
    const body = `${wrong.map(w => `- ${w}`).join('\n')}\n\nSeen on ${SITE} at ${new Date().toUTCString()}, after trying for ${Math.round(PATIENCE / 60)} minutes. What to do is in DEPLOY.md, under “If something looks wrong”.\n\nThis is checked again every few hours, and the issue closes by itself once all is well.`;
    await api('', 'POST', { title: TITLE, body, assignees: [owner] });
    console.log('The owner gets an email about it');
  } else if (!wrong.length && issue) {
    await api(`/${issue.number}/comments`, 'POST', { body: `All is well again (${new Date().toUTCString()}).` });
    await api(`/${issue.number}`, 'PATCH', { state: 'closed' });
    console.log('The owner hears that all is well again');
  }
}

const end = Date.now() + PATIENCE * 1000;
let wrong = await troubles();
while (wrong.length && Date.now() < end) { await wait(Math.min(10000, PATIENCE * 100)); wrong = await troubles(); }
console.log(wrong.length ? wrong.map(w => `FAIL ${w}`).join('\n') : `${SITE} is up, with everything behind it`);
if (token) await tell(wrong); // a red run as well would send the same news every few hours
else process.exitCode = wrong.length ? 1 : 0;

// The watch over the real site (up.mjs): it notices what's wrong, tells the owner once, and says when all is well again.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { startServer } from './helpers.mjs';

/** A server that answers with what `answer(path, method, body)` returns: text, something for JSON, or a number for an error. */
async function pretend(port, answer) {
  const s = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const a = answer(req.url, req.method, body && JSON.parse(body), req.headers);
    res.statusCode = typeof a === 'number' ? a : 200;
    res.end(typeof a === 'string' ? a : JSON.stringify(a));
  });
  await new Promise(r => s.listen(port, r));
  return { url: `http://localhost:${port}`, close: () => { s.closeAllConnections(); s.close(); } };
}
async function look(site, env = {}, live = '') {
  const run = spawn(process.execPath, ['tests/up.mjs', site, live], { env: { ...process.env, GITHUB_TOKEN: '', PATIENCE: '0.5', ...env } });
  let said = '';
  for (const out of [run.stdout, run.stderr]) out.on('data', d => { said += d; });
  const [exit] = await once(run, 'exit');
  return { said, exit };
}

test('the owner hears once that something is wrong, and once that it’s fine again', async t => {
  const site = await startServer(4321, { LIVE_URL: 'http://localhost:4320' });
  let live = await startServer(4320, { SITE_URL: 'https://localhost:4321' });
  const issues = [{ number: 1, title: 'Something is wrong with the site', state: 'open', user: { login: 'a-stranger' } }], comments = [];
  const github = await pretend(4322, (path, method, body, { authorization }) => {
    if (authorization !== 'Bearer t' || !path.startsWith('/repos/owner/jam/issues')) return 401;
    const [, number, more] = path.split('?')[0].slice('/repos/owner/jam/issues'.length).split('/');
    if (more) { comments.push([Number(number), body.body]); return {}; }
    if (number) return Object.assign(issues.find(i => i.number === Number(number)), body);
    if (method === 'GET') return issues.filter(i => i.state === 'open');
    issues.push({ ...body, number: issues.length + 1, state: 'open', user: { login: 'github-actions[bot]' } });
    return issues.at(-1);
  });
  t.after(async () => { github.close(); await site.stop(); await live.stop(); });
  const visit = () => look(site.base, { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'owner/jam', GITHUB_REPOSITORY_OWNER: 'owner', GITHUB_API_URL: github.url }, live.base);

  assert.deepEqual(await visit(), { said: 'http://localhost:4321 is up, with everything behind it\n', exit: 0 });
  assert.equal(issues.length, 1, 'nothing to tell');
  await live.stop();
  for (let i = 0; i < 2; i++) assert.match((await visit()).said, /FAIL The live server doesn’t answer/);
  assert.equal(issues.length, 2, 'one issue, however often it looks');
  assert.deepEqual([issues[1].assignees, issues[1].state], [['owner'], 'open']);
  assert.match(issues[1].body, /^- The live server doesn’t answer, so nobody can open a room or write\.\n/);
  assert.equal((await look(site.base, {}, live.base)).exit, 1, 'by hand it just fails');
  live = await startServer(4320, { SITE_URL: 'https://localhost:4321' });
  assert.equal((await visit()).exit, 0);
  assert.deepEqual(issues.map(i => i.state), ['open', 'closed'], 'closed, and the stranger’s left alone');
  assert.match(comments[0][1], /All is well again/);
});

test('it says in words what’s wrong', async t => {
  const fine = { page: '<meta name="jam-live-url" content="http://localhost:4323">', live: { ok: true, version: '9', accounts: true, storage: 'redis', saving: { on: true, ok: true } }, web: { ok: true, live: { ok: true } }, version: '9' };
  let now = fine;
  const both = await pretend(4323, path => ({ '/': now.page, '/api/config': { version: now.version }, '/readyz': { ...now.live, ...now.web } })[path] ?? 404);
  t.after(() => both.close());
  for (const [change, words] of [
    [{}, /is up/],
    [{ page: 500 }, /website answers with an error \(500\)/],
    [{ web: { live: { ok: false, why: 'refused: check that SITE_URL on the live server has this address' } } }, /don’t get through to the live server: refused: check that SITE_URL/],
    [{ live: { ...fine.live, ok: false, storage: 'redis is not answering, or full' }, web: {} }, /storage for rooms doesn’t take anything \(redis is not answering, or full\)/],
    [{ live: { ...fine.live, saving: { on: false } } }, /SUPABASE_RECORD_KEY isn’t set/],
    [{ live: { ...fine.live, saving: { on: true, ok: false } } }, /press Resume/],
    [{ version: '8' }, /website runs version 8, and the live server 9/],
  ]) {
    now = { ...fine, ...change };
    const { said, exit } = await look(both.url);
    assert.match(said, words);
    assert.equal(exit, words.source === 'is up' ? 0 : 1);
    assert.equal(said.trim().split('\n').length, 1, 'and nothing else');
  }
  assert.match((await look('http://localhost:4324')).said, /website doesn’t answer \(ECONNREFUSED\)/);
});

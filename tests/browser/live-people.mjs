// People for testing a site where everyone needs an account. They sign up through the same door as anybody else, and at the
// end they delete their accounts, with everything they said. A run that's cut off halfway leaves a few behind that nobody has
// the password of. They're easy to tell: test.asha.482913.
import crypto from 'node:crypto';
import { until, wait } from '../helpers.mjs';

const mail = id => `${id.toLowerCase()}@users.sumit-labs.me`;

/** Null when the site has no accounts. */
export async function throwawayPeople(site) {
  const [url, key] = (/<meta name="jam-accounts" content="([^"]*)"/.exec(await (await fetch(site)).text())?.[1] || '').split(' ');
  const where = url && key ? { url, key } : (await (await fetch(`${site}/api/config`)).json()).accounts; // the second: a server on your own computer
  if (!where) return null;
  const made = [];
  async function post(path, body, { token, ...headers } = {}) {
    for (let n = 1; ; n++) {
      const r = await fetch(where.url + path, { method: 'POST', body: JSON.stringify(body), headers: { apikey: where.key, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
      if (r.status !== 429 || n > 6) return r.json().catch(() => ({ ok: false, error: `no answer (${r.status})` }));
      await wait(10000); // Supabase lets one address sign in only so often
    }
  }
  const signIn = p => post('/auth/v1/token?grant_type=password', { email: mail(p.id), password: p.password });
  const nobody = r => r.error_code === 'invalid_credentials'; // never made, turned away, or deleted
  const people = {
    post, signIn,
    api: (token, action, args = {}) => post('/rest/v1/rpc/api', { action, args }, { token }),
    gone: async p => nobody(await signIn(p)),
    /** An ID that's free, and a password, for somebody who doesn't have an account yet. */
    async somebody(name) {
      for (let n = 0; n < 9; n++) {
        const p = { id: `test.${name.toLowerCase()}.${crypto.randomInt(1e5, 1e6)}`, password: crypto.randomBytes(12).toString('base64url') };
        if ((await people.api('', 'id.free', { username: p.id })).free) { made.push(p); return p; } // some numbers look like a rude word
      }
      throw new Error('The database doesn’t say that any user ID is free');
    },
    /** Someone with a new account, signed in: what the page keeps in its storage. */
    async session(name, face = '') {
      const p = await people.somebody(name), r = await post('/functions/v1/account', { action: 'signup', username: p.id, password: p.password, name, face, agree: true });
      if (!r.ok) throw new Error(`No account for ${name}: ${r.error}`);
      const t = await signIn(p);
      return { url: where.url, id: t.user.id, user: t.user.app_metadata.username, admin: false, access: t.access_token, refresh: t.refresh_token, until: Date.now() + t.expires_in * 1000 };
    },
    /** The same as a script for a browser window: whoever opens it is signed in from the start. */
    before: async (name, face) => `try { localStorage.getItem('jam:account') || localStorage.setItem('jam:account', ${JSON.stringify(JSON.stringify(await people.session(name, face)))}); } catch {}`,
    /** Everyone deletes their account. Answers with the IDs that couldn't. */
    async goodbye() {
      const left = [];
      for (const p of made.splice(0)) {
        const t = await signIn(p);
        if (!nobody(t) && !(await people.api(t.access_token, 'delete')).ok) left.push(p.id);
      }
      return left;
    },
  };
  return people;
}

/** What only the services themselves can show, and what's easily forgotten when they're set up. */
export async function setUpRight({ site, live, people, check }) {
  const lie = { 'x-forwarded-for': '192.0.2.1' }; // an address nobody has
  const [r, web] = await Promise.all([`${live}/readyz`, `${site}/api/config`].map(async url => (await fetch(url, { headers: lie })).json()));
  check(r.version === web.version, 'website and live server are the same version', `${web.version} and ${r.version}`);
  check(r.accounts && r.saving?.on && r.saving.ok, 'the live server knows accounts, and saves history');
  if (/^http:/.test(live)) console.log('     on your own computer every address is believed, so there’s nothing to try there');
  else {
    check(r.addresses?.fooled === false && r.addresses.from !== 'connection', 'a visitor can’t pretend to be somewhere else: the live server', `it goes by ${r.addresses?.from}`);
    const f = await people.post('/functions/v1/account', { action: 'address' }, lie);
    check(f.fooled === false && f.from !== 'nowhere', 'a visitor can’t pretend to be somewhere else: signing up', `it goes by ${f.from}`);
  }
  const p = await people.somebody('door'); // Supabase has a sign-up of its own, without our rules. The database must turn away whoever comes that way
  await people.post('/auth/v1/signup', { email: mail(p.id), password: p.password });
  check(await people.gone(p), 'OneMeet’s own sign-up is the only way to an account');
}

/** Somebody new does everything on the page itself: signs up, listens, writes, and deletes the account again. */
export async function comesAndGoes({ site, chrome, people, check, playing }) {
  const me = await people.somebody('new'), words = `hello from ${me.id}`, since = t => `${((Date.now() - t) / 1000).toFixed(1)} s`;
  const p = await chrome.person(`${site}/jam`, { phone: true, stranger: true });
  await p.until(() => !!document.querySelector('#signUpBtn')?.offsetParent, 'the first screen', 30000);
  await p.run(() => window.__jam.go('search'));
  await p.until(() => document.querySelectorAll('#searchStart .card .hit').length > 5, 'shelves', 30000);
  await p.tap('#searchStart .shelf .card .hit');
  await p.until(() => document.querySelector('#accountDialog').open, 'the sign-up page');
  await p.type('#accId', me.id);
  await p.until(() => document.querySelector('#accIdHelp').className === 'good', 'the ID to be free');
  await p.type('#accPw', me.password);
  const t0 = Date.now();
  await p.tap('#accGo');
  await p.until(() => !document.querySelector('#accKeep').hidden, 'the recovery code', 20000);
  await p.tap('#accDone');
  await p.until(playing, 'music', 130000);
  check(true, 'somebody new taps a song, makes an account and hears it', `${since(t0)} after the last button`);
  await p.tab('chat'); await p.type('#chatInput', words); await p.key('Enter');
  const t1 = Date.now(), { access_token: token } = await people.signIn(me);
  const saved = await until(async () => { await wait(1000); return (await people.api(token, 'history.chat', { q: words })).messages?.length === 1; }, { timeout: 40000 }).then(() => true, () => false);
  check(saved, 'what they write is in their history', `after ${since(t1)}`);
  await p.run(() => window.__jam.go('home'));
  await p.tap('#frontMe'); await p.tap('#youMe');
  await p.run(() => { document.querySelector('#meData').open = true; });
  await p.tap('#wipeBtn');
  await p.until(() => document.querySelector('.confirm .danger')?.textContent.trim() === 'Delete my account', 'the question whether they’re sure');
  await p.tap('.confirm .danger');
  await p.until(() => document.querySelector('#againDialog').open, 'the password question');
  await p.type('#againPw', me.password); await p.tap('#againGo');
  await p.until(() => document.body.dataset.account === 'out', 'the account to go', 20000);
  check(await people.gone(me), 'they delete the account on the page, and it’s gone');
  check(!p.errors.length, 'no errors on their page', p.errors.join(' | ').slice(0, 300));
  await p.quit();
}

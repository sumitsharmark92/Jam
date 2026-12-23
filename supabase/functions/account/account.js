// The two steps that only a server may do with passwords: making an account, and setting a new password with a
// recovery code. Everything else (signing in, changing a password, signing out) the app asks Supabase Auth directly.
// Passwords pass through here on their way to Supabase Auth, which keeps only a bcrypt hash. Nothing is logged.
//
// Plain JavaScript with nothing but fetch, so the same file runs on Supabase (index.ts) and in the tests.

const COMMON = new Set(['password', 'passw0rd', 'password1', 'password12', 'password123', '12345678', '123456789', '1234567890', '0123456789', '87654321', '11111111', '00000000', '12341234', '11223344',
  'qwertyui', 'qwerty123', 'qwertyuiop', 'asdfghjk', 'asdfghjkl', 'abcd1234', 'abc12345', 'abcdefgh', 'a1b2c3d4', 'iloveyou', 'iloveyou1', 'india123', 'welcome1', 'welcome123', 'admin123', 'letmein1', 'sunshine', 'princess', 'football', 'baseball', 'superman', 'batman123', 'humtaal1', 'humtaal123']);
const bytes = s => new TextEncoder().encode(s).length;
/** What's wrong with a password, in words, or nothing. */
export function badPassword(password, username = '') {
  const p = String(password ?? ''), low = p.toLowerCase(), id = username.toLowerCase();
  if (p.length < 8) return 'Use a password with at least 8 characters.';
  if (bytes(p) > 72) return 'That password is too long. 72 characters is the most.';
  if (COMMON.has(low) || /^(.)\1+$/.test(p)) return 'That password is one of the first anyone would guess. Pick another.';
  if (id && (low === id || low.replace(/[\d._!@#-]+$/, '') === id)) return 'Don’t use your user ID as your password.';
  return '';
}

const HEADERS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'apikey, authorization, content-type, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-max-age': '86400' };
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' } });
const no = (reason, error) => ({ ok: false, reason, error });
/** Where a request comes from, for limits only: never stored as it is, never logged. Cloudflare, which stands in front of
 *  Supabase, writes cf-connecting-ip itself. The start of x-forwarded-for can be anything a visitor claims, so it's second best. */
function origin(req) {
  for (const from of ['cf-connecting-ip', 'x-forwarded-for']) {
    const ip = (req.headers.get(from) || '').split(',')[0].trim();
    if (ip) return { ip, from };
  }
  return { ip: '', from: 'nowhere' };
}
const TROUBLE = no('trouble', 'Something went wrong. Try again in a minute.');

/** @param {{ url: string, secretKey: string, mailDomain?: string, fetch?: typeof globalThis.fetch }} setup */
export function accountFunction({ url, secretKey, mailDomain = 'users.sumit-labs.me', fetch: get = globalThis.fetch }) {
  // The new secret keys go in "apikey" alone; the old kind (a long token) is also the bearer token.
  const auth = { apikey: secretKey, ...(secretKey.startsWith('eyJ') ? { authorization: `Bearer ${secretKey}` } : {}) };
  async function call(method, path, body) {
    const r = await get(`${url}${path}`, { method, headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { status: r.status, body: await r.json().catch(() => null) };
  }
  async function step(action, args) {
    const r = await call('POST', '/rest/v1/rpc/account', { action, args });
    if (r.status !== 200 || !r.body) throw new Error(`account step ${action}: ${r.status}`);
    return r.body;
  }

  const actions = {
    /** For whoever deploys this. Ask with the header X-Forwarded-For: 192.0.2.1 (an address nobody has): "fooled" must be false. */
    address: (p, { ip, from }) => ({ ok: true, from, fooled: ip === '192.0.2.1' }),
    async signup(p, { ip }) {
      const username = String(p.username ?? '').trim(), wrong = badPassword(p.password, username);
      const check = await step('signup.check', { username, ip, owner_code: p.ownerCode });
      if (!check.ok) return check;
      if (wrong) return no('password', wrong);
      if (p.agree !== true) return no('agree', 'Agree to the terms first.');
      const made = await call('POST', '/auth/v1/admin/users', { email: `${username.toLowerCase()}@${mailDomain}`, password: p.password, email_confirm: true, app_metadata: { username, ...(check.admin ? { admin: true } : {}) } });
      if (made.status >= 300 || !made.body?.id) {
        // Two people wanted the same ID at the same moment, and this one was second.
        const again = await step('signup.check', { username, ip, owner_code: p.ownerCode });
        if (!again.ok) return again;
        console.error('signup failed', made.status, made.body?.error_code || made.body?.code || '');
        return TROUBLE;
      }
      const { recovery } = await step('signup.done', { id: made.body.id, name: p.name, face: p.face }).catch(() => ({}));
      return { ok: true, username, recovery: recovery || null }; // without a code they can make one in the app
    },
    async recover(p, { ip }) {
      const username = String(p.username ?? '').trim(), wrong = badPassword(p.password, username);
      if (wrong) return no('password', wrong);
      const check = await step('recover.check', { username, ip, code: p.code });
      if (!check.ok) return check;
      const set = await call('PUT', `/auth/v1/admin/users/${check.id}`, { password: p.password });
      if (set.status >= 300) { console.error('recover failed', set.status, set.body?.error_code || ''); return TROUBLE; }
      const done = await step('recover.done', { id: check.id });
      return done.ok ? { ok: true, username, recovery: done.recovery } : done;
    },
  };

  return async req => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
    if (req.method !== 'POST') return answer(no('method', 'Send a POST request.'), 405);
    try {
      const text = await req.text();
      if (text.length > 4000) return answer(no('too_big', 'That’s too long.'), 413);
      let p;
      try { p = JSON.parse(text); } catch { return answer(no('bad', 'That isn’t readable.'), 400); }
      const act = Object.hasOwn(actions, p?.action) ? actions[p.action] : null;
      if (!act) return answer(no('unknown', 'Unknown action.'), 400);
      return answer(await act(p, origin(req)));
    } catch (e) {
      console.error('account function', e?.message);
      return answer(TROUBLE, 500);
    }
  };
}

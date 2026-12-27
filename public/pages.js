// The small pages that do something without the app: getting the Android app, deleting an account, and writing to whoever runs this site.
// Passwords go straight to the sign-in service, as they do in the app.
// The page about the Android app: its second button opens the app itself, in the room they came from.
const openApp = document.getElementById('openApp'), room = (new URLSearchParams(location.search).get('room') || '').replace(/[^A-Z0-9]/gi, '').slice(0, 6);
if (openApp && /Android/i.test(navigator.userAgent)) openApp.href = `intent://${location.host}/${room ? `r/${room}` : ''}#Intent;scheme=https;package=me.sumitlabs.humtaal;S.browser_fallback_url=${encodeURIComponent(location.href)};end`;
const { desk: accounts } = await fetch('/api/config').then(r => r.json()).catch(() => ({}));
const send = async (path, body, token) => {
  const r = await fetch(accounts.url + path, { method: 'POST', headers: { apikey: accounts.key, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const api = (action, args, token) => send('/rest/v1/rpc/api', { action, args }, token);

/** Runs `work` when the form is sent. What it returns is shown: a text when something is wrong, or { done } when it worked. */
function handle(id, work) {
  const form = document.getElementById(id);
  form?.addEventListener('submit', async e => {
    e.preventDefault();
    const say = form.querySelector('.say'), button = form.querySelector('button');
    if (!accounts) { say.textContent = 'This isn’t answering right now. Try again in a few minutes.'; return; }
    button.disabled = true;
    say.textContent = '';
    const r = await work(Object.fromEntries(new FormData(form)), form).catch(() => 'Can’t reach Humtaal. Check your connection and try again.');
    button.disabled = false;
    if (typeof r === 'string') { say.textContent = r; return; }
    const p = document.createElement('p');
    p.className = 'done'; p.tabIndex = -1; p.textContent = r.done;
    form.replaceWith(p);
    p.focus();
  });
}

handle('deleteForm', async ({ username, password, sure }) => {
  username = username.trim();
  if (!username || !password) return 'Type your user ID and your password.';
  if (!sure) return 'Tick the box, so we know you mean it.';
  const into = await send('/auth/v1/token?grant_type=password', { email: `${username.toLowerCase()}@users.sumit-labs.me`, password });
  if (into.status === 429) return 'Too many tries from here. Wait a few minutes and try again.';
  if ((into.data?.error_code || into.data?.code) === 'user_banned') return 'This account is suspended. Write to us, and we’ll delete it for you.';
  if (into.status >= 500) return 'This isn’t answering right now. Try again in a few minutes.';
  if (into.status !== 200) return 'That user ID and password don’t belong together.';
  const r = await api('delete', {}, into.data.access_token);
  if (!r.data?.ok) return r.data?.error || 'Something went wrong. Try again.';
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('jam:')) localStorage.removeItem(k); } catch { /* private mode */ }
  return { done: 'Your account is deleted. Goodbye, and thanks for listening.' };
});

handle('contactForm', async ({ text, reply }) => {
  const r = await api('contact', { text, reply });
  return r.data?.ok ? { done: 'Thanks. Your message was sent.' } : r.data?.error || 'Something went wrong. Try again.';
});

// Settings from the server (/api/config): call relays, Google sign-in, which music sources are on.
import { S } from './state.js';

export const configReady = fetch('/api/config').then(r => r.json())
  .then(c => { Object.assign(S.config, c); return S.config; })
  .catch(() => S.config);

configReady.then(c => {
  if (!c.analytics) return;
  const s = document.createElement('script');
  s.src = '/_vercel/insights/script.js';
  s.defer = true;
  document.head.append(s);
});

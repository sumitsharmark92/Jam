// Humtaal's service worker: opens instantly from the home screen, shows a friendly page offline,
// and opens the right room when a mention notification is tapped.
const CACHE = 'humtaal-__VERSION__';
const SHELL = __SHELL__;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => /^(humtaal|jamroom)-/.test(k) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  // Music, covers and the API always go straight to the network.
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/r/')) return;
  if (req.mode === 'navigate') {
    // Pages: the network first, so people get the latest version.
    e.respondWith(fetch(req).catch(() => caches.match(url.pathname === '/' ? '/' : req).then(r => r || caches.match('/offline.html'))));
    return;
  }
  // Fingerprinted assets, fonts and icons: from the cache first.
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok && /^\/(assets|fonts|icons|stage)\//.test(url.pathname)) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const to = e.notification.data?.url || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => new URL(c.url).origin === location.origin);
    return open ? open.focus() : self.clients.openWindow(to);
  }));
});

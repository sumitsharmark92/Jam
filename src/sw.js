// OneMeet's service worker: opens instantly from the home screen, shows a friendly page offline,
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
    // Pages: the network first, so people get the latest version. At / somebody new gets the homepage from the server; but whoever
    // has this worker has been in the app, so for them / is the app at once.
    const page = /^\/(jam)?$/.test(url.pathname) ? '/jam' : req;
    e.respondWith(fetch(page).catch(() => caches.match(page).then(r => r || caches.match('/offline.html'))));
    return;
  }
  // Fingerprinted assets, fonts and icons: from the cache first.
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok && /^\/(assets|fonts|icons|stage)\//.test(url.pathname)) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })));
});
// A friend calls: "Asha is jamming". It comes from the live server through the browser's own service, also when OneMeet is closed.
self.addEventListener('push', e => {
  let n = {};
  try { n = e.data.json(); } catch { /* shown in plain words then */ }
  e.waitUntil(self.registration.showNotification(String(n.title || 'OneMeet'), {
    body: String(n.body || 'A friend is jamming. Tap to join.'), tag: String(n.tag || 'call'), renotify: true, icon: '/icons/icon-192.png', badge: '/icons/badge.png', vibrate: [80, 60, 80],
    data: { url: /^\/(?!\/)/.test(n.url) ? n.url : '/', call: true },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const to = e.notification.data?.url || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => new URL(c.url).origin === location.origin);
    if (open && e.notification.data?.call) open.postMessage({ join: new URL(to, location.origin).searchParams.get('room') });
    return open ? open.focus() : self.clients.openWindow(to);
  }));
});

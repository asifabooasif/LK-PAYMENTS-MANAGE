/* ════════════════════════════════════════════════════════════════════
   SERVICE WORKER — instant loads + works offline.
   • App files: cache-first, refreshed in the background
   • Firebase SDK / fonts / CDN libs: stale-while-revalidate
   • Firestore & auth traffic: never touched (Firestore has its own
     offline cache in IndexedDB)
   Bump VERSION whenever you deploy new files.
   ════════════════════════════════════════════════════════════════════ */
const VERSION = 'ls-v20.2.0';
const SHELL = `${VERSION}-shell`;
const RUNTIME = `${VERSION}-runtime`;
const FILES = [
  './', './index.html', './manifest.webmanifest', './assets/icon.svg', './assets/icon-192.png', './assets/icon-512.png',
  './css/base.css', './css/components.css', './css/pages.css',
  './js/app.js', './js/config.js',
  './js/core/utils.js', './js/core/icons.js', './js/core/store.js', './js/core/adapters.js', './js/core/models.js', './js/core/db.js',
  './js/core/engine.js', './js/core/intel.js', './js/core/recurring.js', './js/core/voice.js', './js/core/rules.js', './js/core/ui.js', './js/core/charts.js', './js/core/router.js', './js/core/holidays-data.js', './js/core/demo-seed.js',
  './js/modules/dashboard.js', './js/modules/cheques.js', './js/modules/approvals.js', './js/modules/banks.js', './js/modules/books.js',
  './js/modules/payees.js', './js/modules/adjustments.js', './js/modules/calendar.js', './js/modules/reports.js', './js/modules/reconcile.js',
  './js/modules/print.js', './js/modules/daily.js', './js/modules/guardian.js', './js/modules/admin.js', './js/modules/settings.js', './js/modules/review.js', './js/modules/notify.js', './js/modules/planner.js', './js/modules/receivables.js', './js/modules/recurring.js', './js/modules/swipe.js', './js/modules/payee-match.js', './js/modules/reports2.js'
];
const SWR_HOSTS = ['www.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net', 'cdnjs.cloudflare.com'];
const NEVER = ['firestore.googleapis.com', 'identitytoolkit.googleapis.com', 'securetoken.googleapis.com', 'www.googleapis.com', 'generativelanguage.googleapis.com', 'api.deepseek.com', 'apis.google.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).catch(err => console.warn('[sw] precache', err)));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => !k.startsWith(VERSION)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (NEVER.some(h => url.hostname === h) || url.pathname.includes('/__/auth/')) return;

  // page navigations: network first, fall back to cached shell
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(SHELL).then(c => c.put('./index.html', copy)); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  // same-origin app files: cache first, update in background
  if (url.origin === location.origin) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => {
      const net = fetch(req).then(r => { if (r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(req, copy)); } return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  // CDN / SDK / fonts: stale-while-revalidate
  if (SWR_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(RUNTIME).then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
  }
});

/* Notification clicks open (or focus) the app on the right page */
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { await c.focus(); if ('navigate' in c) try { await c.navigate(url); } catch (_) {} return; } }
    return self.clients.openWindow(url);
  })());
});

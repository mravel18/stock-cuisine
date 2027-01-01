'use strict';
// Permet d'ouvrir l'appli sans réseau. En ligne, la version publiée est toujours préférée.
const CACHE = 'stock-cuisine-v5';
const PAGES = ['./', 'index.html', 'style.css', 'ingredients.js', 'config.js', 'sync.js', 'notifications.js', 'recettes.js', 'foyer-ui.js', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
const CDN = 'https://cdn.jsdelivr.net/npm/zxing-wasm@';

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PAGES.map(p => new Request(p, { cache: 'reload' })))));
});

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const c of await caches.keys()) if (c.startsWith('stock-cuisine-') && c !== CACHE) await caches.delete(c);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const local = new URL(request.url).origin === location.origin;
  if (local) e.respondWith(reseauDabord(request, e));
  else if (request.url.startsWith(CDN)) e.respondWith(cacheDabord(request));
});

async function cacheDabord(request) {
  const cache = await caches.open(CACHE);
  const garde = await cache.match(request.url);
  if (garde) return garde;
  const r = await fetch(request);
  if (r.ok) await cache.put(request.url, r.clone());
  return r;
}

async function reseauDabord(request, e) {
  const cache = await caches.open(CACHE);
  const reseau = fetch(request.url, { cache: 'no-cache' }).then(async r => {
    if (r.ok) await cache.put(request.url, r.clone());
    return r;
  });
  e.waitUntil(reseau.catch(() => {}));
  const garde = await cache.match(request.url);
  if (!garde) return reseau;
  const attente = new Promise(ok => setTimeout(() => ok(garde), 3000));
  return Promise.race([reseau.then(r => r.ok ? r : garde).catch(() => garde), attente]);
}

/* ---------- Notifications ---------- */
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data.json(); } catch { /* message vide : texte par défaut */ }
  e.waitUntil(self.registration.showNotification(m.titre || 'Stock cuisine', {
    body: m.texte || 'Un produit arrive à sa date limite.', icon: 'icon-180.png', tag: 'dlc', lang: 'fr'
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    return page ? page.focus() : self.clients.openWindow('./');
  })());
});

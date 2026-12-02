// Cache-first for replay data, models and hashed bundles, so a second visit (or a bad connection) is instant.
const C = 'replay-v1';
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const immutable = u.pathname.startsWith('/a/') || u.pathname.startsWith('/assets/') || u.hostname === 'cdn.cloudflare.steamstatic.com';
  if (!immutable) return; // html: network as usual
  e.respondWith(caches.open(C).then(async c => {
    const hit = await c.match(e.request);
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
    return res;
  }));
});

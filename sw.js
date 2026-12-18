// The build supplies VERSION and FILES as immutable constants.
const scope = self.registration.scope;
const prefix = 'tri-pocket:' + scope + ':';
const cacheName = prefix + VERSION;
const assets = FILES.map(file => new URL(file, scope).href);
self.addEventListener('install', event => {
    event.waitUntil(caches.open(cacheName).then(cache =>
        cache.addAll(assets.map(url => new Request(url, { cache: 'reload' })))));
});
self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) {
            if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
        }
        await self.clients.claim();
    })());
});
self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;
    // A fragment only identifies a position within the same static document.
    // Keep query strings distinct and never cache arbitrary routes.
    const resource = new URL(event.request.url);
    resource.hash = '';
    const url = resource.href === scope ? new URL('index.html', scope).href : resource.href;
    if (!assets.includes(url)) return;
    event.respondWith(caches.open(cacheName).then(async cache =>
        (await cache.match(url)) || Response.error()));
});

/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * Offline cache for noVNC's own files. Everything else (the websocket, the
 * file server, and anything else on the same origin such as a chat window)
 * is left alone.
 *
 * Files are served from the cache and refreshed in the background, so an
 * updated noVNC shows up the second time the page is opened.
 * Change CACHE to throw the old copies away.
 */

const CACHE = 'novnc-shell-v1';
const SCOPE = new URL(self.registration.scope).pathname;
const OWN = ['vnc.html', 'manifest.webmanifest', 'defaults.json',
             'mandatory.json', 'package.json'];
const OWN_DIRECTORIES = ['app/', 'core/', 'vendor/'];

function isOurs(url) {
    if (url.origin !== self.location.origin) { return false; }
    if (!url.pathname.startsWith(SCOPE)) { return false; }
    const path = url.pathname.slice(SCOPE.length);
    return OWN.includes(path) || OWN_DIRECTORIES.some(d => path.startsWith(d));
}

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) {
            if (key !== CACHE && key.startsWith('novnc-shell-')) {
                await caches.delete(key);
            }
        }
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET' || request.headers.has('range')) { return; }
    const url = new URL(request.url);
    if (!isOurs(url)) { return; }

    event.respondWith((async () => {
        const cache = await caches.open(CACHE);
        // The page is opened with connection settings in the address, which
        // must not make every address a separate copy
        const cached = await cache.match(request, { ignoreSearch: true });
        const refresh = fetch(request).then((response) => {
            if (response.ok && response.type === 'basic') {
                const key = new Request(url.origin + url.pathname);
                cache.put(key, response.clone());
            }
            return response;
        });
        if (cached) {
            // keep the worker alive until the copy is refreshed, and ignore
            // failures (offline)
            event.waitUntil(refresh.catch(() => {}));
            return cached;
        }
        return refresh;
    })());
});

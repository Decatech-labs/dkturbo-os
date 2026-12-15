/* global self, caches, fetch, Request, Response, URL, AbortController, setTimeout, clearTimeout */
const version = 'dkturbo-music-shell-2';
const fallback = '/musica-sin-conexion.html';
const stylesheet = '/musica-sin-conexion.css';
const covers = [
  '/music-art/pulso.png',
  '/music-art/orbita.png',
  '/music-art/marea.png',
  '/music-art/horizonte.png',
];
const shellResources = [fallback, stylesheet, ...covers];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(version)
      .then((cache) =>
        cache.addAll(
          shellResources.map((url) => new Request(url, { cache: 'reload', credentials: 'omit' })),
        ),
      ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('dkturbo-music-shell-') && key !== version)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  const [reply] = event.ports;
  if (event.data !== 'dkturbo-music-shell-status' || !reply) return;
  event.waitUntil(
    Promise.all(shellResources.map((path) => caches.match(path, { cacheName: version })))
      .then((resources) => reply.postMessage(resources.every((item) => item?.ok)))
      .catch(() => reply.postMessage(false)),
  );
});

async function openMusic(request) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  let response;
  try {
    response = await fetch(request, { cache: 'no-store', signal: controller.signal });
    if (response.status < 500) return response;
  } catch {
    // Transport failures and timeouts can use the public recovery page.
  } finally {
    clearTimeout(timeout);
  }
  return (await caches.match(fallback, { cacheName: version })) || response || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (url.pathname === stylesheet || covers.includes(url.pathname)) {
    event.respondWith(
      caches.match(url.pathname, { cacheName: version }).then((cached) => cached || fetch(request)),
    );
  } else if (request.mode === 'navigate' && url.pathname === '/musica') {
    event.respondWith(openMusic(request));
  }
});

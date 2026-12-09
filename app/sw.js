// Service worker: guarda la aplicación en el dispositivo para que se abra sin conexión.
// Estrategia "stale-while-revalidate": responde desde la caché al instante y actualiza en segundo plano,
// de modo que una versión nueva publicada se usa en la siguiente apertura.
// Las cartas del IHM no pasan por aquí: las guarda la propia app en la caché 'ncs-charts-v1'.

const VERSION = 'ncs-app-v1';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './geometry.js',
  './session.js',
  './vessel.js',
  './wms.js',
  './charts.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('ncs-app-') && key !== VERSION) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    // Las navegaciones (con o sin ?consulta) se sirven con index.html.
    const key = request.mode === 'navigate' ? './index.html' : request;
    const cached = await cache.match(key, { ignoreSearch: request.mode === 'navigate' });
    const network = fetch(request).then((response) => {
      if (response.ok && response.type === 'basic') cache.put(key, response.clone());
      return response;
    });
    if (cached) {
      event.waitUntil(network.catch(() => undefined));
      return cached;
    }
    return network;
  })());
});

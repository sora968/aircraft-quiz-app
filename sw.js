const CACHE_NAME = 'study-quiz-v13';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/app.css',
  './css/liquid-glass.css',
  './js/storage.js',
  './js/validator.js',
  './js/grader.js',
  './js/deepseek.js',
  './js/liquid-glass.js',
  './js/app.js',
  './data/default-bank.js',
  './data/aircraft-electrical-system.json',
  './assets/icon.svg',
  './assets/images/fig_trim_tab.png',
  './assets/images/fig_flap.png',
  './assets/images/fig_ice_scan_light.png',
  './assets/images/fig_taxi_light.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = event.request.url;
  // Never cache external API calls (DeepSeek / custom endpoints)
  if (event.request.method !== 'GET' || !url.startsWith(self.location.origin)) {
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((resp) => {
        if (resp && resp.status === 200) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return resp;
      }).catch(() => cached);
    })
  );
});

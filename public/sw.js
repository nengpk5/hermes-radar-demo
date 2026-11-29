// Service Worker for AI Radar Offline-First PWA
const CACHE_NAME = 'ai-radar-cache-v3';  // BUMP VERSION TO PURGE OLD CACHE
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './app.js',  // CHANGE TO NETWORK-FIRST STRATEGY
  './manifest.json',
  './data/news.json',
  './sw.js'   // also cache service worker itself
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE).catch((err) => {
        console.warn('Pre-cache error (non-fatal):', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // NETWORK-FIRST for app.js and index.html (critical for fresh code)
  if (url.pathname.includes('/app.js') || url.pathname === '/index.html') {
    event.respondWith(
      fetch(event.request)
        .then(networkResponse => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
          }
          return networkResponse;
        })
        .catch(() => {
          // Fallback to cache if network fails (unlikely for critical files)
          return caches.match(event.request);
        })
    );
  } else {
    // Stale-while-revalidate for everything else (data, static files)
    event.respondWith(
      caches.match(event.request).then(cachedResponse => {
        const fetchPromise = fetch(event.request)
          .then(networkResponse => {
            if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
              const clone = networkResponse.clone();
              caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);
      })
    );
  }
});
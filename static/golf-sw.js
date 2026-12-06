/**
 * golf-sw.js - Dedicated Service Worker for Desert Golfing Standalone Fullscreen PWA
 * Enables 100% offline gameplay, instant cached asset delivery, and fullscreen standalone mobile experience.
 */

const CACHE_NAME = 'lachlan-desert-golfing-v6';
const PRECACHE_ASSETS = [
  '/golf/',
  '/golf-manifest.json',
  '/css/components/desert_golfing_standalone.css',
  '/js/pwa-runtime.js',
  '/js/golf-standalone.js',
  '/js/desert-golfing/config.js',
  '/js/desert-golfing/math.js',
  '/js/desert-golfing/save-manager.js',
  '/js/desert-golfing/sound-engine.js',
  '/js/desert-golfing/terrain-world.js',
  '/js/desert-golfing/physics-engine.js',
  '/js/desert-golfing/input-controller.js',
  '/js/desert-golfing/terrain-renderer.js',
  '/js/desert-golfing/game-instance.js',
  '/js/desert-golfing/index.js',
  '/stickers/desert-golfing-icon.svg',
  '/favicon.ico'
];

const PRECACHE_SET = new Set(PRECACHE_ASSETS);

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.allSettled(
        PRECACHE_ASSETS.map(function (assetUrl) {
          return fetch(assetUrl, { cache: 'reload' }).then(function (res) {
            if (res && res.ok && !res.redirected) {
              return cache.put(assetUrl, res);
            }
          });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (cacheNames) {
      return Promise.all(
        cacheNames.map(function (cache) {
          if (cache !== CACHE_NAME && cache.startsWith('lachlan-desert-golfing-')) {
            return caches.delete(cache);
          }
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  const url = new URL(event.request.url);

  if (event.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  // Handle navigation requests under /golf
  if (event.request.mode === 'navigate') {
    if (!url.pathname.startsWith('/golf')) {
      return;
    }
    event.respondWith(
      fetch(event.request)
        .then(function (response) {
          if (response && response.ok && !response.redirected) {
            const responseClone = response.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then(function (cache) {
                return cache.put('/golf/', responseClone);
              }).catch(function () {})
            );
          }
          return response;
        })
        .catch(function () {
          return caches.match('/golf/', { ignoreSearch: true }).then(function (cached) {
            return cached || caches.match(event.request, { ignoreSearch: true });
          });
        })
    );
    return;
  }

  if (!url.pathname.startsWith('/golf') && !PRECACHE_SET.has(url.pathname)) {
    return;
  }

  // Cache-busted assets (?h=<hash>): require exact URL match first so fresh HTML never pairs
  // with stale JS/CSS from an older deploy; fall back to ignoreSearch only when offline.
  if (url.search) {
    event.respondWith(
      caches.match(event.request).then(function (exactCached) {
        if (exactCached) {
          return exactCached;
        }
        return fetch(event.request).then(function (networkResponse) {
          if (networkResponse && networkResponse.ok && !networkResponse.redirected && networkResponse.type === 'basic') {
            const cloneExact = networkResponse.clone();
            const clonePathname = networkResponse.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then(function (cache) {
                return Promise.all([
                  cache.put(event.request, cloneExact),
                  cache.put(url.pathname, clonePathname)
                ]);
              }).catch(function () {})
            );
          }
          return networkResponse;
        }).catch(function () {
          return caches.match(event.request, { ignoreSearch: true }).then(function (fallbackCached) {
            return fallbackCached || new Response('', { status: 503, statusText: 'Offline' });
          });
        });
      })
    );
    return;
  }

  // Bare URLs: cache-first with background stale-while-revalidate update.
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(function (cachedResponse) {
      const networkUpdate = fetch(event.request).then(function (networkResponse) {
        if (networkResponse && networkResponse.ok && !networkResponse.redirected && networkResponse.type === 'basic') {
          const clone = networkResponse.clone();
          return caches.open(CACHE_NAME).then(function (cache) {
            return cache.put(url.pathname, clone);
          }).then(function () {
            return networkResponse;
          });
        }
        return networkResponse;
      }).catch(function () {
        return null;
      });

      if (cachedResponse) {
        event.waitUntil(networkUpdate);
        return cachedResponse;
      }

      return networkUpdate.then(function (networkResponse) {
        return networkResponse || new Response('', { status: 503, statusText: 'Offline' });
      });
    })
  );
});

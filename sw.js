/* 护资小助手 · Service Worker
 * 离线缓存应用外壳（HTML/CSS/JS/图标），不影响 AI 接口（跨域 POST 直接放行）。
 */
const CACHE_NAME = 'nursing-assistant-v6';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/icons.js',
  './js/question-bank.js',
  './js/bank-6000.js',
  './js/data.js',
  './js/ai.js',
  './js/app.js',
  './icon.svg',
  './icon-512.png',
  './icon-maskable-512.png',
  './icon-192.png',
  './icon-180.png',
  './icon-167.png',
  './icon-152.png',
  './icon-144.png',
  './icon-120.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
      .catch((err) => {
        console.warn('[SW] 部分核心资源预缓存失败：', err && err.message);
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 导航页面：网络优先，失败回退缓存，确保离线仍可打开
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) =>
            cached || caches.match('./index.html')
          )
        )
    );
    return;
  }

  // 同源静态资源：缓存优先，回退网络，网络成功后更新缓存
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) {
          // 后台刷新缓存
          fetch(request)
            .then((response) => {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
            })
            .catch(() => {});
          return cached;
        }
        return fetch(request)
          .then((response) => {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
            return response;
          })
          .catch(() => cached);
      })
    );
    return;
  }

  // 跨域资源（html2pdf CDN 等）：缓存优先，失败回退网络
  event.respondWith(
    caches.match(request).then((cached) =>
      cached || fetch(request).then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      }).catch(() => cached)
    )
  );
});

// 消息通信：用于手动跳过等待
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Cache only this public portfolio. No form results, third-party data or private routes.
const CACHE = 'siera-portfolio-v1';
const PAGE = /^\/(?:index\.html|portfolio-search-entry\/|(?:about|ata|shimmer|pictalkoo|nanwang|yingzao|algorithm|shihai|junma|yunhe|nanyunhe|suxie)(?:\.html)?)?$/;
const FILE = /^\/(?:_fast\/|assets\/|folder-portfolio\/|portfolio-search-entry\/|[^/]+\.(?:css|js)$)/;
const STATIC = /\.(?:css|js|svg|webp|png|jpe?g|avif|gif|woff2?|ttf|otf)$/i;

function kind(url) {
  if (url.origin !== self.location.origin) return null;
  const path = url.pathname;
  if (PAGE.test(path) && !url.search) return 'page';
  if (url.search && !/^\?v=[\w.-]+$/.test(url.search)) return null;
  if (path === '/assets/home-refresh/projects.json') return 'catalog';
  if (path === '/portfolio-sw.js' || !FILE.test(path) || !STATIC.test(path)) return null;
  return path.startsWith('/_fast/') ? 'immutable' : 'asset';
}

async function remember(key, response, type) {
  if (response.status !== 200 || response.redirected || response.type !== 'basic' ||
      /no-store|private/i.test(response.headers.get('cache-control') || '')) return;
  const mime = response.headers.get('content-type') || '';
  if (type === 'page') {
    if (!mime.includes('text/html') || !(await response.clone().text()).includes('data-portfolio-cache')) return;
  } else if (mime.includes('text/html')) return;
  const cache = await caches.open(CACHE);
  await cache.put(key, response);
}

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

// On the first visit, copy already downloaded files from the browser cache only.
self.addEventListener('message', event => {
  if (event.data?.type !== 'portfolio-visited' || !Array.isArray(event.data.urls)) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const queue = [...new Set(event.data.urls)].slice(0, 300);
    async function copy() {
      while (queue.length) {
        const key = queue.shift();
        try {
          const type = kind(new URL(key));
          if (!type || await cache.match(key)) continue;
          const response = await fetch(key, {mode: 'same-origin', cache: 'only-if-cached'});
          await remember(key, response, type);
        } catch { /* The browser may have evicted the file. */ }
      }
    }
    await Promise.all([copy(), copy(), copy()]);
  })().catch(() => {}));
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range') || req.cache === 'no-store') return;
  const type = kind(new URL(req.url));
  if (!type || (type === 'page' && req.mode !== 'navigate')) return;

  const saved = caches.open(CACHE).then(cache => cache.match(req.url)).catch(() => null);
  if (type === 'page' || type === 'catalog') {
    // Give fresh HTML priority. On a slow connection, reuse the last successful visit.
    const online = fetch(req);
    event.waitUntil(online.then(r => remember(req.url, r.clone(), type)).catch(() => {}));
    event.respondWith((async () => {
      const fallback = await saved;
      if (!fallback) return online;
      const slow = new Promise(resolve => setTimeout(() => resolve(fallback), 1600));
      return Promise.race([online.then(r => r.status >= 500 ? fallback : r, () => fallback), slow]);
    })());
    return;
  }

  // Reuse fingerprinted files indefinitely. Revalidate other assets once per day.
  const update = saved.then(async hit => {
    if (hit && (type === 'immutable' || Date.now() - Date.parse(hit.headers.get('date')) < 86400000)) return null;
    return fetch(req);
  });
  event.waitUntil(update.then(r => r && remember(req.url, r.clone(), type)).catch(() => {}));
  event.respondWith(saved.then(hit => hit || update));
});

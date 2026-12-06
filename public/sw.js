/*
 * Monai service worker.
 *
 * Scope is deliberately small, because this is a finance app that runs under a
 * login: an offline cache that stored rendered pages would keep one account's
 * numbers on disk for the next person who opens the device. So nothing
 * authenticated is ever cached.
 *
 *   - precache: the offline page, icons, manifest (static, no user data)
 *   - navigations: network only, falling back to /offline.html when the
 *     network is gone (never a cached copy of a page)
 *   - /assets/* and icons: cache-first, safe because Vite hashes the names
 *   - everything else (server functions, API routes): untouched
 *
 * Bump VERSION whenever the caching rules change: it names the cache, so old
 * entries are dropped on activate.
 */
const VERSION = 'v1'
const SHELL_CACHE = `monai-shell-${VERSION}`
const ASSET_CACHE = `monai-assets-${VERSION}`
const OFFLINE_URL = '/offline.html'

/** Static, user-independent files worth having on first paint. */
const PRECACHE = [
  OFFLINE_URL,
  '/manifest.json',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
]

const MAX_ASSET_ENTRIES = 80

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE)
      // One bad URL must not block the install.
      await Promise.all(
        PRECACHE.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})),
      )
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, ASSET_CACHE])
      const names = await caches.keys()
      await Promise.all(names.filter((name) => !keep.has(name)).map((name) => caches.delete(name)))
      await self.clients.claim()
    })(),
  )
})

async function trimAssets() {
  const cache = await caches.open(ASSET_CACHE)
  const keys = await cache.keys()
  if (keys.length <= MAX_ASSET_ENTRIES) return
  await Promise.all(keys.slice(0, keys.length - MAX_ASSET_ENTRIES).map((key) => cache.delete(key)))
}

function cacheable(response) {
  return Boolean(response) && response.ok && response.type === 'basic'
}

async function cacheFirst(request) {
  const cached = await caches.match(request)
  if (cached) return cached

  const response = await fetch(request)
  if (cacheable(response)) {
    const cache = await caches.open(ASSET_CACHE)
    await cache.put(request, response.clone())
    await trimAssets()
  }
  return response
}

async function offlineFallback() {
  const cached = await caches.match(OFFLINE_URL)
  return (
    cached ??
    new Response('<h1>Offline</h1><p>Reconnect to open Monai.</p>', {
      status: 503,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  )
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname === '/sw.js') return
  // Live money data and session-scoped RPC: never cached, never replayed.
  if (url.pathname.startsWith('/api/')) return
  if (url.pathname.startsWith('/_server')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const offline = await offlineFallback()
        return new Response(offline.body, {
          status: 503,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      }),
    )
    return
  }

  // Vite emits content-hashed filenames, so a hit is always current.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request))
    return
  }

  if (url.pathname.startsWith('/icons/') || url.pathname.startsWith('/splash/')) {
    event.respondWith(cacheFirst(request))
  }
})

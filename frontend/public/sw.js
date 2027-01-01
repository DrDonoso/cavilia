// Vite inserts only public files, never URLs visited by a user or authenticated responses.
const shell = self.__CAVILIA_SHELL
const prefix = 'cavilia-capture-'
const cacheName = prefix + shell.version

async function install() {
  const cache = await caches.open(cacheName)
  const requests = shell.paths.map(path =>
    new Request(path, { credentials: 'omit', redirect: 'error', cache: 'reload' }),
  )
  await cache.addAll(requests)
  await self.skipWaiting()
}

async function activate() {
  const names = await caches.keys()
  await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName).map(name => caches.delete(name)))
  await self.clients.claim()
}

self.addEventListener('install', event => event.waitUntil(install()))
self.addEventListener('activate', event => event.waitUntil(activate()))
self.addEventListener('message', event => {
  if (event.origin !== self.location.origin || !event.source || event.data !== 'cavilia:check-shell') return
  event.waitUntil(caches.has(cacheName).then(ready => {
    if (ready) event.source.postMessage('cavilia:shell-ready')
  }))
})

async function navigate(request) {
  let response
  try {
    response = await fetch(request, { signal: AbortSignal.timeout?.(5000) })
    if (response.status < 500) return response
  } catch (error) {
    if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error
  }
  return (await caches.match('/index.html', { cacheName })) ?? response ?? Response.error()
}

self.addEventListener('fetch', event => {
  const { request } = event
  const { origin, pathname, search } = new URL(request.url)
  if (request.method !== 'GET' || origin !== self.location.origin) return
  if (request.mode === 'navigate') {
    const launch = pathname === '/' && search === '?launch=pwa'
    const page = /^\/(?:capture(?:\/(?:record|write))?|notes|archive|originals|b\/[1-9]\d*|settings(?:\/[a-z-]+)?|admin)?$/
    if (launch || (!search && page.test(pathname))) event.respondWith(navigate(request))
  } else if (!search && shell.paths.includes(pathname)) {
    event.respondWith(caches.match(pathname, { cacheName }).then(cached => cached ?? fetch(request)))
  }
})

// Shows, under /preview/, the GoCoder that gocoder.self.build made in this browser: its files are in
// the cache "gocoder-preview", and all others come from the site. Nothing outside /preview/ goes
// through here, so a broken build cannot break GoCoder itself. See app/js/self.js.

self.addEventListener('install', function () { self.skipWaiting() })
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()) })

self.addEventListener('fetch', function (event) {
  const url = new URL(event.request.url)
  if (url.origin !== location.origin || !url.pathname.startsWith('/preview/')) return // such as a request of a Go program
  event.respondWith(previewFile(url))
})

async function previewFile(url) {
  const path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname
  const own = await (await caches.open('gocoder-preview')).match(path)
  if (own) return own
  // A missing preview must never open the deployed reviewer or editor. Let Pages
  // serve the static preview loader or the inert preview 404 at the original URL.
  if (url.pathname === '/preview/' || path === '/preview/app/index.html' || path === '/preview/app/reviewer.html' || path === '/preview/app/reviewer') {
    return fetch(url.pathname + url.search, { cache: 'no-store' })
  }
  // With ?v= an address always has the same file. Others can have changed.
  const cache = url.searchParams.has('v') ? 'default' : 'no-cache'
  const response = await fetch(url.pathname.slice('/preview'.length) + url.search, { cache: cache })
  // A page may not be given a response that was redirected.
  return response.redirected ? new Response(response.body, { status: response.status, headers: response.headers }) : response
}

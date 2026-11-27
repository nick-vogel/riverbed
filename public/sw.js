// Installability only — no offline cache (spec scope). A registered service
// worker with a fetch handler is what Chromium's install-criteria checks for;
// this one is a pure passthrough, so it changes nothing about how requests
// are served.
self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request))
})

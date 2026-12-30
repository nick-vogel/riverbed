import { definePlugin } from 'nitro'

import { finishRunningWork } from './runningWork'

// Ends the built server when it is told to stop (riverbed#126). Nitro closes the port and
// drains the open requests, but the open Mongo sockets then keep the process alive until
// Docker kills it after 10 seconds.
//
// `vite.config.ts` loads this in the production build only.
export default definePlugin(({ hooks }) => {
  // Nitro waits for this work and for the open requests together, for up to
  // `SERVER_SHUTDOWN_TIMEOUT` seconds (the Dockerfile sets 8). Work that needs longer is
  // cut. The job lease then lets a later `/run` pick the job up again.
  hooks.hook('shutdown', ({ waitUntil }) => {
    finishRunningWork(waitUntil)
    // A request that is still open gets its answer, and then its connection has to go.
    // Kept alive, it holds the stop until the client drops it or the time is up.
    hooks.hook('response', (res) => {
      try {
        res.headers.set('connection', 'close')
      } catch {
        // `Response.redirect` makes headers that cannot change. That one connection waits.
      }
    })
  })

  // Forced, and not a close of each Mongo client: there are two today, and the next socket
  // that somebody opens would bring the fault back. Nitro calls this after the wait above,
  // so do no waiting here.
  hooks.hook('close', () => process.exit(0))
})

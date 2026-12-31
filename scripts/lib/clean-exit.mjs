// How a gate stops the BUILT server and judges the stop (riverbed#126).
import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

/** Docker kills a container this long after SIGTERM, so a stop that needs longer has failed. */
export const DOCKER_GRACE_MS = 10_000

/**
 * `env` without `CI` and `TEST`. Nitro's server ignores SIGTERM when either one is set, and
 * the default action of the signal then ends it at once. A gate would report a clean stop
 * that production never sees. GitHub sets `CI` on every run.
 */
export const withSignalHandling = ({ CI: _ci, TEST: _test, ...env }) => env

/**
 * Send SIGTERM and wait for the end, with SIGKILL at `graceMs` as Docker does.
 * `signal` is null when the process ended by itself.
 */
export const stopAndTime = (child, { graceMs = DOCKER_GRACE_MS } = {}) =>
  new Promise((resolve) => {
    const started = performance.now()
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ ms: 0, code: child.exitCode, signal: child.signalCode })
      return
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), graceMs)
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      resolve({ ms: Math.round(performance.now() - started), code, signal })
    })
    child.kill('SIGTERM')
  })

/** One line for a report: `code 0 after 41ms`. */
export const describeStop = ({ ms, code, signal }) => `${signal ?? `code ${code}`} after ${ms}ms`

const listen = (onSocket) =>
  new Promise((resolve, reject) => {
    const sockets = new Set()
    const server = createServer((socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.on('error', () => {}) // the server under test may be killed with this socket open
      onSocket(socket)
    })
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: server.address().port,
        open: () => sockets.size,
        close: () => {
          for (const socket of sockets) socket.destroy()
          server.close()
        },
      }),
    )
  })

/** Accepts connections and never answers. A database driver keeps its socket open here. */
export const silentListener = () => listen(() => {})

/** A mail server that takes `delayMs` to accept each message, so a stop can land inside a send. */
export const slowMailServer = async ({ delayMs }) => {
  const counts = { started: 0, delivered: 0, lastAt: 0 }
  const server = await listen((socket) => {
    let inBody = false
    let buffer = ''
    socket.write('220 gate\r\n')
    socket.on('data', async (chunk) => {
      buffer += chunk
      if (inBody) {
        if (!buffer.endsWith('\r\n.\r\n')) return
        buffer = ''
        inBody = false
        await sleep(delayMs)
        if (socket.destroyed) return
        counts.delivered += 1
        counts.lastAt = performance.now()
        socket.write('250 ok\r\n')
        return
      }
      const lines = buffer.split('\r\n')
      buffer = lines.pop()
      for (const line of lines) {
        if (/^DATA/i.test(line)) {
          inBody = true
          counts.started += 1
          socket.write('354 go\r\n')
        } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n')
        else socket.write('250 ok\r\n')
      }
    })
  })
  return { ...server, counts }
}

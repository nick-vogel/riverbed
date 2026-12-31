import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { codeOf } from '../../scripts/lib/source-scan.mjs'
import cleanExit from './cleanExitPlugin'
import { trackRunningWork } from './runningWork'

// The Nitro plugin that ends the process, driven with stand-in hooks.
//
// WHAT THIS CANNOT OBSERVE: a process that really ends. `scripts/gate-clean-exit.mjs`
// stops the built server in CI, and `scripts/gate-production-boot.mjs` does it with a
// database and with mail being sent.

const ROOT = resolve(__dirname, '..', '..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

const install = () => {
  const hooks: Record<string, (arg?: unknown) => unknown> = {}
  const hook = (name: string, fn: (arg?: unknown) => unknown) => {
    hooks[name] = fn
  }
  void cleanExit({ hooks: { hook } } as never) // a Nitro plugin may return a promise, and this one has nothing to wait for
  return hooks
}

describe('the clean exit plugin', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('riverbed.runningWork')]
  })

  it('hands the running work to the stop, and does not end the process there', () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    void trackRunningWork(new Promise(() => {})) // never settles, and only its registration matters
    const waitUntil = vi.fn()

    install().shutdown?.({ waitUntil })

    expect(waitUntil).toHaveBeenCalledTimes(1)
    expect(exit).not.toHaveBeenCalled()
  })

  it('closes the connection of a request that was still open, or the stop waits for the client to do it', () => {
    const hooks = install()
    expect(hooks.response).toBeUndefined()

    hooks.shutdown?.({ waitUntil: vi.fn() })
    const answer = new Response('ok')
    hooks.response?.(answer)

    expect(answer.headers.get('connection')).toBe('close')
  })

  it('leaves an answer alone whose headers cannot change, and does not fail it', () => {
    const hooks = install()
    hooks.shutdown?.({ waitUntil: vi.fn() })
    const redirect = Response.redirect('http://localhost/login')

    expect(() => hooks.response?.(redirect)).not.toThrow()
    expect(redirect.status).toBe(302)
  })

  it('ends the process with code 0 once Nitro has finished the stop', () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)

    install().close?.()

    expect(exit).toHaveBeenCalledWith(0)
  })
})

describe('the settings around it', () => {
  it('loads the plugin in the production build only, so Ctrl-C on the dev server is untouched', () => {
    expect(codeOf(read('vite.config.ts'))).toMatch(
      /plugins: env\.command === 'build' \? \['\.\/src\/lib\/cleanExitPlugin\.ts'\] : \[\]/,
    )
  })

  it('gives running work 8 seconds, which is under the 10 that Docker waits', () => {
    expect(read('Dockerfile')).toMatch(/^ENV SERVER_SHUTDOWN_TIMEOUT=8$/m)
  })

  it('counts the scheduled poll as running work, because its caller can hang up first', () => {
    expect(codeOf(read('src/payload.config.ts'))).toMatch(/return trackRunningWork\(Promise\.resolve\(endpoint\.handler\(req\)\)\)/)
  })
})

import { spawn } from 'node:child_process'

import nodemailer from 'nodemailer'
import { afterEach, describe, expect, it } from 'vitest'

import { describeStop, slowMailServer, stopAndTime, withSignalHandling } from './clean-exit.mjs'

const children = []
/** A process that runs `code` after it has printed `ready`. */
const start = async (code) => {
  const child = spawn(process.execPath, ['-e', `${code}; setInterval(() => {}, 1000); console.log('ready')`], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  children.push(child)
  await new Promise((resolve) => child.stdout.once('data', resolve))
  return child
}

afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL')
})

describe('stopping a server in a gate', () => {
  it('reports the code of a process that ends by itself', async () => {
    const child = await start("process.on('SIGTERM', () => process.exit(3))")
    expect(await stopAndTime(child)).toMatchObject({ code: 3, signal: null })
  })

  it('kills a process that stays, and says so', async () => {
    const child = await start("process.on('SIGTERM', () => {})")
    const stop = await stopAndTime(child, { graceMs: 200 })
    expect(stop).toMatchObject({ code: null, signal: 'SIGKILL' })
    expect(stop.ms).toBeGreaterThanOrEqual(190)
    expect(describeStop(stop)).toMatch(/^SIGKILL after \d+ms$/)
  })

  it('does not call the default action of the signal a clean exit', async () => {
    const child = await start('')
    expect(await stopAndTime(child)).toMatchObject({ code: null, signal: 'SIGTERM' })
  })

  it('returns at once for a process that has already ended', async () => {
    const child = await start("process.on('SIGTERM', () => process.exit(0))")
    await stopAndTime(child)
    expect(await stopAndTime(child)).toEqual({ ms: 0, code: 0, signal: null })
  })

  it('takes out the two names that switch off signal handling in Nitro, and nothing else', () => {
    expect(withSignalHandling({ CI: 'true', TEST: '1', PORT: '1' })).toEqual({ PORT: '1' })
  })
})

describe('the slow mail server', () => {
  it('takes a real message, and counts it only after the delay', async () => {
    const mail = await slowMailServer({ delayMs: 100 })
    try {
      const sending = nodemailer
        .createTransport({ host: '127.0.0.1', port: mail.port })
        .sendMail({ from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't' })
      await expect.poll(() => mail.counts.started).toBe(1)
      expect(mail.counts.delivered).toBe(0)
      await sending
      expect(mail.counts.delivered).toBe(1)
    } finally {
      mail.close()
    }
  })
})

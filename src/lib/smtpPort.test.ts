import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

// The scans' shared comment-stripper, so a mention of the hazard in prose is
// never read as code. Shared with `scripts/lib/lane.test.mjs` rather than copied:
// a detector that disagrees with its twin is the failure these scans catch.
import { codeOf } from '../../scripts/lib/source-scan.mjs'

import { resolveSmtpPort } from './smtpPort'

// WHY THIS FILE EXISTS.
//
// `src/lib/mailer.ts` used to read `Number(process.env.SMTP_PORT || 1025)`, and
// 1025 is the address of the MAIN CHECKOUT's Mailpit SMTP port. A lane's dev
// server started without `SMTP_PORT` therefore posted every magic link into the
// main checkout's mailbox while that lane's gates read its own and found nothing.
// The guessed value was reachable and working, which is what made the bug quiet.
// This is RVBD-70 in a second place, and it is closed the same way: fail closed.

describe('resolveSmtpPort', () => {
  it('returns the port it is given', () => {
    expect(resolveSmtpPort({ SMTP_PORT: '1207' })).toBe(1207)
  })

  // Production points this at Cloudflare Email Service on 465, and the mailer
  // switches implicit TLS on exactly that number. A resolver that rewrote it
  // would silently downgrade production mail.
  it('returns 465 unchanged, which is what selects implicit TLS', () => {
    expect(resolveSmtpPort({ SMTP_PORT: '465' })).toBe(465)
  })

  it('refuses an unset port and names the variable', () => {
    expect(() => resolveSmtpPort({})).toThrow(/SMTP_PORT/)
  })

  // An empty string is what a `.env` line with nothing after the `=` produces,
  // and `Number('')` is 0, so an unchecked read turns it into a port rather than
  // into a refusal.
  it('refuses an empty port', () => {
    expect(() => resolveSmtpPort({ SMTP_PORT: '' })).toThrow(/SMTP_PORT/)
  })

  it('refuses a port that is not a number', () => {
    expect(() => resolveSmtpPort({ SMTP_PORT: 'mailpit' })).toThrow(/SMTP_PORT/)
  })

  it('refuses a port outside the TCP range', () => {
    expect(() => resolveSmtpPort({ SMTP_PORT: '0' })).toThrow(/SMTP_PORT/)
    expect(() => resolveSmtpPort({ SMTP_PORT: '70000' })).toThrow(/SMTP_PORT/)
  })

  // The refusal has to be actionable: the old failure mode was silence, and a
  // message that does not say what to set trades silence for a puzzle.
  it('names a way out in the message', () => {
    expect(() => resolveSmtpPort({})).toThrow(/pnpm lane/)
  })

  const original = process.env.SMTP_PORT
  afterEach(() => {
    if (original === undefined) delete process.env.SMTP_PORT
    else process.env.SMTP_PORT = original
  })

  it('reads process.env when given no environment', () => {
    process.env.SMTP_PORT = '2525'
    expect(resolveSmtpPort()).toBe(2525)
  })
})

// --- the convention ----------------------------------------------------------

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Every `.ts` and `.tsx` under `src/`, tests excluded. */
const sourceFiles: { name: string; source: string }[] = []
const collect = (dir: string) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      collect(full)
      continue
    }
    if (!/\.tsx?$/.test(entry.name)) continue
    if (/\.test\.tsx?$/.test(entry.name)) continue
    sourceFiles.push({ name: full.slice(SRC.length + 1), source: readFileSync(full, 'utf8') })
  }
}
collect(SRC)


/** An inline default for the mail port, in either of the spellings that work. */
const INLINE_SMTP_DEFAULT = /process\.env\.SMTP_PORT\s*(\|\||\?\?)/

describe('no app module carries an inline SMTP_PORT default', () => {
  // ANTI-VACUITY. A scan that examines an empty list passes by finding nothing,
  // and this whole block is worthless the day the collector stops matching.
  it('examines the app sources at all', () => {
    expect(sourceFiles.length).toBeGreaterThanOrEqual(100)
  })

  it('recognises the spellings that would reintroduce the hazard', () => {
    expect(INLINE_SMTP_DEFAULT.test('Number(process.env.SMTP_PORT || 1025)')).toBe(true)
    expect(INLINE_SMTP_DEFAULT.test('Number(process.env.SMTP_PORT ?? 1025)')).toBe(true)
  })

  it('does not flag prose about the hazard', () => {
    expect(INLINE_SMTP_DEFAULT.test(codeOf('// Number(process.env.SMTP_PORT || 1025)\nconst x = 1'))).toBe(
      false,
    )
  })

  it('finds none under src/', () => {
    const offenders = sourceFiles
      .filter((f) => INLINE_SMTP_DEFAULT.test(codeOf(f.source)))
      .map((f) => f.name)
    expect(offenders).toEqual([])
  })

  // The mailer reaches the port through the resolver, and nowhere else. A second
  // reader of the variable is a second place the fallback can grow back.
  it('has the mailer take its port from the resolver', () => {
    const mailer = codeOf(sourceFiles.find((f) => f.name === 'lib/mailer.ts')!.source)
    expect(mailer).toContain('resolveSmtpPort()')
    expect(mailer).not.toContain('process.env.SMTP_PORT')
    expect(mailer).not.toMatch(/\b1025\b/)
  })

  // The transport is built on first use rather than at import. Built at import,
  // the refusal fires whenever anything in the module graph touches the mailer,
  // including a build, rather than when mail is actually sent.
  it('builds the transport lazily, so the refusal fires on a send', () => {
    const mailer = codeOf(sourceFiles.find((f) => f.name === 'lib/mailer.ts')!.source)
    expect(mailer).not.toMatch(/^const transport = nodemailer\.createTransport/m)
  })
})

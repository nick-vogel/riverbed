import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import {
  PER_LANE_NAMES,
  auditLocalEnv,
  exampleNames,
  expectedNames,
  formatAudit,
  interpretChild,
  scrubbedEnv,
} from './local-env.mjs'

// eng-pipeline#51, Seam 1, pointed at the secrets repo in #53. `pnpm env:check`
// decrypts this project's `local.env` from the secrets repo (or lays `.env`
// over) into a child and reports which names arrived. These tests pin the pure half: which
// names are expected, which ones the file must never hold, and that the report
// carries names and never a value. The decrypting half needs the `dev` key, so it
// runs on Nick's Mac and never in CI.

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')
const EXAMPLE = readFileSync(resolve(REPO_ROOT, '.env.example'), 'utf8')

describe('exampleNames', () => {
  it('reads every name set on its own line', () => {
    expect(exampleNames('A=1\nB=\nC=x=y\n')).toEqual(['A', 'B', 'C'])
  })

  // `# POSTGRES_URL=` documents a route, and nobody reaches it by forgetting a file.
  it('skips a commented name', () => {
    expect(exampleNames('# A=1\n#B=\n  # C=x\nD=1\n')).toEqual(['D'])
  })

  it('skips blank lines and prose', () => {
    expect(exampleNames('\n# ---- Database ----\nnot a line\nA=1\n')).toEqual(['A'])
  })

  // Anti-vacuity: the real file has to yield the names the app reads, or every
  // check below passes against an empty list.
  it('finds the secrets in the real .env.example', () => {
    const names = exampleNames(EXAMPLE)
    expect(names).toContain('PAYLOAD_SECRET')
    expect(names).toContain('BETTER_AUTH_SECRET')
    expect(names).toContain('CRON_SECRET')
    expect(names.length).toBeGreaterThan(15)
  })
})

describe('expectedNames', () => {
  // A set MONGODB_URL beats the derived per-worktree database, and APP_URL beats
  // the lane origin the launcher fills in. One committed file reaches every lane,
  // so neither may be in it.
  it('leaves out every per-lane name', () => {
    const names = expectedNames('MONGODB_URL=x\nAPP_URL=y\nNEXT_PUBLIC_SERVER_URL=z\nPAYLOAD_SECRET=\n')
    expect(names).toEqual(['PAYLOAD_SECRET'])
  })

  it('leaves the per-lane names out of the real list', () => {
    const names = expectedNames(EXAMPLE)
    for (const lane of PER_LANE_NAMES) expect(names).not.toContain(lane)
    expect(names).toContain('PAYLOAD_SECRET')
  })
})

describe('auditLocalEnv', () => {
  const expected = ['A', 'B']

  it('passes when every expected name arrived and no lane name did', () => {
    const audit = auditLocalEnv({ expected, env: { A: '1', B: '' } })
    expect(audit).toEqual({ ok: true, expectedCount: 2, missing: [], laneNames: [], quoted: [] })
  })

  // An empty value still counts: `S3_BUCKET=` is how dev says "write to local disk".
  it('counts an empty value as present', () => {
    expect(auditLocalEnv({ expected, env: { A: '', B: '' } }).missing).toEqual([])
  })

  it('fails on a missing name, and names it', () => {
    const audit = auditLocalEnv({ expected, env: { A: '1' } })
    expect(audit.ok).toBe(false)
    expect(audit.missing).toEqual(['B'])
  })

  it('fails on a per-lane name in the file, and names it', () => {
    const audit = auditLocalEnv({ expected, env: { A: '1', B: '2', MONGODB_URL: 'mongodb://x/y' } })
    expect(audit.ok).toBe(false)
    expect(audit.laneNames).toEqual(['MONGODB_URL'])
  })

  // SOPS gives quotes no special handling, so `PAYLOAD_SECRET="abc"` arrives with
  // the quotes as part of the value. dotenv used to strip them, so a file made from
  // an old `.env` can change a value without anyone seeing it.
  it('fails on a value wrapped in quotes, and names it', () => {
    const audit = auditLocalEnv({ expected, env: { A: '"1"', B: "'2'" } })
    expect(audit.ok).toBe(false)
    expect(audit.quoted).toEqual(['A', 'B'])
  })

  it('does not call a value with one inner quote a quoted value', () => {
    expect(auditLocalEnv({ expected, env: { A: 'Riverbed <"x">', B: '"' } }).quoted).toEqual([])
  })
})

describe('formatAudit', () => {
  const SECRET = 'do-not-print-this-value'

  it('prints names and never a value', () => {
    const audit = auditLocalEnv({
      expected: ['A', 'B'],
      env: { A: `"${SECRET}"`, MONGODB_URL: SECRET },
    })
    const text = formatAudit(audit)
    expect(text).toContain('B')
    expect(text).toContain('MONGODB_URL')
    expect(text).not.toContain(SECRET)
  })

  it('says PASS only on a passing audit', () => {
    const pass = auditLocalEnv({ expected: ['A'], env: { A: '1' } })
    expect(formatAudit(pass, 'riverbed/local.env')).toMatch(/^PASS: riverbed\/local.env delivers all 1 names/m)
    const fail = auditLocalEnv({ expected: ['A'], env: {} })
    expect(formatAudit(fail)).not.toMatch(/^PASS/m)
  })
})

describe('scrubbedEnv', () => {
  // The decrypting child starts from this, so any expected or per-lane name it
  // reports can only have come from the file. Without the scrub, a MONGODB_URL
  // typed in the shell would read as a leak, and a PAYLOAD_SECRET exported in the
  // shell would hide a file that lacks one.
  it('removes every expected and per-lane name', () => {
    const env = scrubbedEnv({
      env: { PATH: '/bin', HOME: '/h', PAYLOAD_SECRET: 'x', MONGODB_URL: 'y', APP_URL: 'z' },
      expected: ['PAYLOAD_SECRET'],
    })
    expect(env).toEqual({ PATH: '/bin', HOME: '/h' })
  })

  // The `dev` key lives in the SOPS default key file, so the child needs HOME to
  // find it. Anything that names a key is kept for the same reason.
  it('keeps what SOPS needs to find a key', () => {
    const env = scrubbedEnv({
      env: { HOME: '/h', SOPS_AGE_KEY_FILE: '/k', XDG_CONFIG_HOME: '/c' },
      expected: [],
    })
    expect(env).toEqual({ HOME: '/h', SOPS_AGE_KEY_FILE: '/k', XDG_CONFIG_HOME: '/c' })
  })
})

describe('the scripts that need values run through the env wrapper', () => {
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'))
  const wrapped = (name) => pkg.scripts[name].startsWith('node scripts/with-env.mjs ')

  // `dev` is pinned exactly in dev-launch.test.mjs, and in the contrast test below.
  for (const name of ['test', 'start', 'migrate', 'generate:types', 'generate:importmap', 'gate']) {
    it(`runs \`pnpm ${name}\` through scripts/with-env.mjs`, () => {
      expect(wrapped(name)).toBe(true)
    })
  }

  // CI has no age key, and `pnpm build` reads no run-time value: the `VITE_*`
  // build-time names come from repository variables in CI and in release.yml.
  // `pnpm payload` takes any Payload command, and the wrapper runs fixed
  // commands only. Both stay bare, and the contrast with `dev` is what makes this
  // a rule rather than a snapshot.
  it('wraps `pnpm dev` and leaves `pnpm build` and `pnpm payload` bare', () => {
    expect([wrapped('dev'), wrapped('build'), wrapped('payload')]).toEqual([true, false, false])
  })

  // The gate suites take their own flags (`--fast`, `--list`), and the wrapper's
  // gate profile passes them on.
  for (const name of ['gate:reader', 'gate:demo']) {
    it(`runs \`pnpm ${name}\` through the gate profile`, () => {
      expect(pkg.scripts[name]).toMatch(/^node scripts\/with-env\.mjs gate gate-[a-z-]+-suite$/)
    })
  }
})

describe('interpretChild', () => {
  const SECRET = 'do-not-print-this-value'

  it('reads the verdict the child printed', () => {
    expect(interpretChild({ status: 0, stdout: '{"audit":{"ok":true}}' })).toEqual({ verdict: { audit: { ok: true } } })
  })

  // sops missing from PATH: the cause surfaces as the spawn error's own code.
  it('names the spawn error when sops cannot run', () => {
    const run = { error: Object.assign(new Error('spawn sops ENOENT'), { code: 'ENOENT' }), status: null }
    expect(interpretChild(run).failure).toMatch(/could not run sops \(ENOENT\)/)
  })

  // No key, or a file sops cannot decrypt: sops has said why on stderr already,
  // and the exit status is carried through so it is not reported as a pass.
  it('carries the sops exit status when the decrypt fails', () => {
    expect(interpretChild({ status: 128, stdout: '' }).failure).toMatch(/exited 128/)
  })

  it('never echoes a child that printed something other than its verdict', () => {
    const result = interpretChild({ status: 0, stdout: `PAYLOAD_SECRET=${SECRET}` })
    expect(result.failure).toMatch(/other than its verdict/)
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })
})
